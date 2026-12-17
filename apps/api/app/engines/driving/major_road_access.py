"""Major-road access through actual entries into SLA-designated roads.

The SLA National Map Line ``Layers/Major_Road`` classification determines the
target roads. A locally persisted OSMnx driving graph finds legal, directed
entry junctions; Google Routes measures driving time from the listing to them.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass

from app.adapters.routing.base import RouteResult, RoutingProvider, RoutingUnavailableError
from app.adapters.routing.batch import RouteCall, run_bounded_route_calls
from app.adapters.transport_data.major_road_network import (
    MajorRoadEntryPoint,
    MajorRoadMapping,
    SlaMajorRoad,
    SlaMajorRoadStore,
    SlaOsmMajorRoadMappingStore,
    entry_target_distance_to_road_metres,
    find_candidate_sla_major_roads,
)
from app.core.logging import get_logger
from app.domain.enums import ComponentStatus, Provenance
from app.domain.transport_models import ComponentResult, not_assessed, provider_error
from app.engines.driving.major_road_geometry import validate_sustained_major_road_entry
from app.engines.time_utils import next_occurrence_at_hour
from app.engines.transport_config import DRIVING_CONFIG, DrivingConfig

logger = get_logger(__name__)

BASELINE_MEASUREMENT = "baseline_estimated_driving_time"
AM_PEAK_MEASUREMENT = "am_peak_traffic_aware_driving_time"


def entry_point_to_dict(point: MajorRoadEntryPoint) -> dict:
    """Serialise an entry so shortlisted-home evidence can reuse it exactly."""
    return {
        "name": point.name,
        "major_road_id": point.major_road_id,
        "node_id": point.node_id,
        "latitude": point.latitude,
        "longitude": point.longitude,
        "candidate_id": point.candidate_id,
        "target_latitude": point.target_latitude,
        "target_longitude": point.target_longitude,
        "matching_confidence": point.matching_confidence,
    }


def entry_point_from_dict(data: dict) -> MajorRoadEntryPoint:
    return MajorRoadEntryPoint(
        name=data["name"],
        major_road_id=data["major_road_id"],
        node_id=data["node_id"],
        latitude=data["latitude"],
        longitude=data["longitude"],
        matched_edge_ids=(),
        candidate_id=data.get("candidate_id") or "",
        target_latitude=data.get("target_latitude"),
        target_longitude=data.get("target_longitude"),
        matching_confidence=data.get("matching_confidence") or "TOPOLOGY_VALIDATED",
    )


@dataclass
class MajorRoadAccessOutcome:
    result: ComponentResult
    selected_point: MajorRoadEntryPoint | None
    selected_route: RouteResult | None
    candidate_points: list[MajorRoadEntryPoint]
    actual_access_coordinate: tuple[float, float] | None = None


def diversify_by_road(sorted_candidates: list[MajorRoadEntryPoint]) -> list[MajorRoadEntryPoint]:
    """Interleave nearest-first candidates across their roads.

    With a dense catalogue the nearest ten entries can all lie on one road, so
    a better road would never be routed. Roads are ordered by their nearest
    entry; the result takes one entry from each road in turn (nearest-first
    within a road), so the first batch of any size covers as many distinct
    roads as there are. The length is unchanged, so this costs no extra
    requests, and with one road the order is exactly the input order.
    """
    by_road: dict[str, list[MajorRoadEntryPoint]] = {}
    for point in sorted_candidates:  # dicts keep first-seen order = each road's nearest entry first
        by_road.setdefault(point.major_road_id, []).append(point)
    if len(by_road) <= 1:
        return list(sorted_candidates)
    queues = list(by_road.values())
    ordered: list[MajorRoadEntryPoint] = []
    for rank in range(max(len(queue) for queue in queues)):
        ordered.extend(queue[rank] for queue in queues if rank < len(queue))
    return ordered


def baseline_route_batches(
    nearest_first: list[MajorRoadEntryPoint], batch_size: int, max_batches: int
) -> list[list[MajorRoadEntryPoint]]:
    """Split nearest-first candidates into the baseline's routing batches.

    The first batch is the union of the plain nearest-first top ``batch_size``
    and the road-diverse top ``batch_size`` (deduplicated, kept in nearest-first
    order), so a block's nearest entries are never dropped in favour of road
    diversity, nor road diversity in favour of the nearest entries. It is at
    most twice ``batch_size``. Later batches take the remaining entries in
    plain nearest-first order, ``batch_size`` at a time, so widening never
    jumps to far-away entries before nearer ones.
    """
    batch_size = max(1, batch_size)
    diverse = diversify_by_road(nearest_first)
    first_ids = {id(point) for point in nearest_first[:batch_size]} | {id(point) for point in diverse[:batch_size]}
    first = [point for point in nearest_first if id(point) in first_ids]
    rest = [point for point in nearest_first if id(point) not in first_ids]
    batches = [first] if first else []
    batches.extend(rest[i : i + batch_size] for i in range(0, len(rest), batch_size))
    return batches[: max(1, max_batches)]


def _score_for_minutes(minutes: float) -> float:
    if minutes <= 4:
        return 95.0
    if minutes <= 7:
        return 85.0
    if minutes <= 10:
        return 72.0
    if minutes <= 15:
        return 58.0
    if minutes <= 22:
        return 42.0
    return 25.0


def _not_assessed(weight: float, explanation: str, limitation: str) -> MajorRoadAccessOutcome:
    result = not_assessed("major_road_access", weight, explanation, limitations=[limitation])
    return MajorRoadAccessOutcome(result, None, None, [])


def compute_major_road_access(
    latitude: float,
    longitude: float,
    routing: RoutingProvider,
    config: DrivingConfig = DRIVING_CONFIG,
    *,
    roads: tuple[SlaMajorRoad, ...] | None = None,
    mapping: MajorRoadMapping | None = None,
    baseline: bool = False,
) -> MajorRoadAccessOutcome:
    """Route to precomputed valid OSM-derived Major Road entries.

    ``baseline=True`` (the nationwide measurement) uses the provider's static
    driving route — OneMap — whose response already carries the geometry used
    for entry validation, so no separate detail/alternatives request is made.
    The measurement is a baseline estimated driving time, not AM-peak or
    traffic-aware. ``baseline=False`` keeps the original traffic-aware path.
    """
    weight = config.weight_major_road_access
    roads = SlaMajorRoadStore.load() if roads is None else roads
    mapping = SlaOsmMajorRoadMappingStore.load() if mapping is None else mapping
    if not roads:
        return _not_assessed(
            weight,
            "Official SLA Major_Road geometry is unavailable.",
            "Refresh the filtered SLA National Map Line artifact before assessing major-road access.",
        )
    if mapping is None:
        return _not_assessed(
            weight,
            "The precomputed SLA-to-OSM Major Road mapping is unavailable or incompatible.",
            "Rebuild the mapping after refreshing the SLA Major Road or Singapore OSM graph artifact.",
        )

    candidate_roads = find_candidate_sla_major_roads(
        roads,
        latitude,
        longitude,
        config.major_road_search_safety_radius_m,
        config.major_road_candidate_limit,
    )
    if not candidate_roads:
        return _not_assessed(
            weight,
            "No SLA-designated Major Road is within the defensive search safety bound.",
            "The bound protects against missing/out-of-area source data; it is not an access-quality threshold.",
        )

    candidates: list[MajorRoadEntryPoint] = []
    dropped_far_targets = 0
    for road in candidate_roads:
        precomputed = mapping.road_for(road.identifier)
        if precomputed is None:
            continue
        for entry in precomputed.entry_nodes:
            # A catalogue target far from its own road (a long OSM edge that
            # only partly follows it) is a bad hypothesis; never route to it.
            if (
                entry_target_distance_to_road_metres(entry.routing_coordinate, road)
                > config.major_road_entry_target_max_road_distance_m
            ):
                dropped_far_targets += 1
                continue
            candidates.append(entry)
    if not candidates:
        return _not_assessed(
            weight,
            "Nearby SLA Major Roads could not be matched to a valid OSM driving entry junction.",
            "No access is inferred from a nearby line geometry, bridge, or grade-separated crossing.",
        )

    # Local distance is deliberately only an API-cost guard.  It has no role
    # in final selection, which is based on Google duration then distance.
    candidates = sorted(
        candidates,
        key=lambda point: (
            (point.latitude - latitude) ** 2 + (point.longitude - longitude) ** 2,
            point.major_road_id,
            point.candidate_id or point.node_id,
        ),
    )
    # The free baseline path may widen beyond the first batch (see
    # ``_baseline_major_road_access``); the paid path never does. The baseline
    # path's first batch is the union of the nearest-first and road-diverse top
    # N (see ``baseline_route_batches``), so one dense road cannot fill it and
    # the nearest entries are never dropped. The paid
    # path keeps plain nearest-first: its Google calls are billed and its
    # shortlisted-home results cannot be re-measured here.
    all_sorted_candidates = candidates  # nearest-first; the baseline path batches it itself
    candidates = candidates[: config.max_major_road_route_candidates]
    logger.info(
        "major_road_catalogue_candidates_selected",
        catalogue_version=mapping.catalogue_version,
        nearby_sla_road_count=len(candidate_roads),
        catalogue_candidate_count=sum(
            len(mapping.road_for(road.identifier).entry_nodes)
            for road in candidate_roads
            if mapping.road_for(road.identifier) is not None
        ),
        locally_filtered_count=len(candidates),
    )
    departure = next_occurrence_at_hour(config.am_peak_hour)
    if baseline:
        return _baseline_major_road_access(
            latitude,
            longitude,
            routing,
            config,
            all_sorted_candidates,
            candidate_roads,
            mapping,
            weight,
            dropped_far_targets=dropped_far_targets,
        )
    calls = [
        RouteCall(
            key=(
                f"major-road:{latitude:.6f}:{longitude:.6f}:{point.routing_coordinate[0]:.6f}:"
                f"{point.routing_coordinate[1]:.6f}:{departure.isoformat()}"
            ),
            call=lambda point=point: routing.get_driving_route_summary(
                (latitude, longitude), point.routing_coordinate, departure, traffic_aware=True
            ),
        )
        for point in candidates
    ]
    routed = [
        (point, outcome.result)
        for point, outcome in zip(candidates, run_bounded_route_calls(calls), strict=True)
        if outcome.result is not None
    ]
    if not routed:
        return _not_assessed(
            weight,
            "Google Routes could not confirm driving access to any valid Major Road entry.",
            "Failed candidate routes are discarded; no OSM-time or geometric fallback is used.",
        )
    routed.sort(
        key=lambda item: (
            item[1].duration_minutes,
            item[1].distance_metres,
            item[0].major_road_id,
            item[0].node_id,
        )
    )
    detailed = routed[: config.major_road_full_polyline_candidate_limit]
    detail_calls = [
        RouteCall(
            key=(
                f"major-road-detail:{latitude:.6f}:{longitude:.6f}:{point.routing_coordinate[0]:.6f}:"
                f"{point.routing_coordinate[1]:.6f}:{departure.isoformat()}"
            ),
            call=lambda point=point: routing.get_driving_alternatives(
                (latitude, longitude), point.routing_coordinate, departure
            ),
        )
        for point, _route in detailed
    ]
    roads_by_identifier = {road.identifier: road for road in candidate_roads}
    validated: list[tuple[MajorRoadEntryPoint, RouteResult, object]] = []
    for (point, _initial_route), outcome in zip(detailed, run_bounded_route_calls(detail_calls), strict=True):
        alternatives = outcome.result or []
        if not alternatives or point.major_road_id not in roads_by_identifier:
            continue
        detailed_route = alternatives[0]
        validation = validate_sustained_major_road_entry(
            detailed_route, roads_by_identifier[point.major_road_id], point, config
        )
        if validation.valid:
            validated.append((point, detailed_route, validation))
    if not validated:
        logger.info(
            "major_road_access_no_sustained_entry",
            catalogue_version=mapping.catalogue_version,
            google_routed_count=len(routed),
            detailed_candidate_count=len(detailed),
        )
        return _not_assessed(
            weight,
            (
                "Google routes reached candidate destinations but none showed sustained travel "
                "on the intended SLA Major Road."
            ),
            (
                "Candidate junctions are hypotheses; crossings, frontage roads, and routes "
                "without usable geometry are rejected."
            ),
        )
    validated.sort(
        key=lambda item: (
            item[1].duration_minutes,
            item[1].distance_metres,
            item[0].major_road_id,
            item[0].candidate_id or item[0].node_id,
        )
    )
    selected_point, selected_route, selected_validation = validated[0]
    logger.info(
        "major_road_access_selected",
        catalogue_version=mapping.catalogue_version,
        selected_sla_road=selected_point.major_road_id,
        selected_candidate=selected_point.candidate_id,
        selected_duration_minutes=selected_route.duration_minutes,
        validated_count=len(validated),
    )
    score = _score_for_minutes(selected_route.duration_minutes)
    evidence = [
        {
            "selected": point == selected_point,
            "sla_major_road_name": point.name,
            "sla_major_road_id": point.major_road_id,
            "osm_entry_node": point.node_id,
            "entry_latitude": point.latitude,
            "entry_longitude": point.longitude,
            "candidate_id": point.candidate_id,
            "catalogue_target_latitude": point.routing_coordinate[0],
            "catalogue_target_longitude": point.routing_coordinate[1],
            "matched_osm_edge_ids": [list(edge_id) for edge_id in point.matched_edge_ids],
            "google_driving_distance_metres": route.distance_metres,
            "google_driving_duration_minutes": route.duration_minutes,
            "provider": route.provider,
            "traffic_aware": route.traffic_aware,
            "sustained_overlap_metres": validation.sustained_overlap_metres,
            "actual_access_latitude": validation.actual_access_latitude,
            "actual_access_longitude": validation.actual_access_longitude,
            "validation_reason": validation.reason,
        }
        for point, route, validation in validated
    ]
    result = ComponentResult(
        name="major_road_access",
        value={
            "selected_access_point": selected_point.name,
            "selected_major_road": selected_point.name,
            "peak_duration_minutes": selected_route.duration_minutes,
            "routed_distance_metres": selected_route.distance_metres,
            "routed_duration_minutes": selected_route.duration_minutes,
            "actual_access_latitude": selected_validation.actual_access_latitude,
            "actual_access_longitude": selected_validation.actual_access_longitude,
            "catalogue_version": mapping.catalogue_version,
        },
        score=score,
        weight=weight,
        status=ComponentStatus.CALCULATED,
        explanation=(
            f"Fastest Google-routed drive with sustained entry onto SLA Major Road {selected_point.name} "
            f"in approximately {selected_route.duration_minutes:.1f} min."
        ),
        strengths=[
            f"{len(routed)} locally filtered catalogue entrance(s) were duration-ranked; "
            f"{len(validated)} passed sustained SLA-road geometry validation."
        ],
        limitations=[
            (
                "OSM topology supplies the offline entry hypothesis; Google route geometry "
                "validates sustained SLA-road entry."
            ),
        ],
        evidence=evidence,
        source="SLA National Map Line Major_Road + versioned OSM topology catalogue + Google Routes geometry",
        provenance=Provenance.ROUTED_LIVE,
        confidence="high" if selected_route.traffic_aware else "medium",
    )
    return MajorRoadAccessOutcome(
        result,
        selected_point,
        selected_route,
        [point for point, _route, _validation in validated],
        (selected_validation.actual_access_latitude, selected_validation.actual_access_longitude)
        if selected_validation.actual_access_latitude is not None
        and selected_validation.actual_access_longitude is not None
        else None,
    )


def _baseline_major_road_access(
    latitude: float,
    longitude: float,
    routing: RoutingProvider,
    config: DrivingConfig,
    candidates: list[MajorRoadEntryPoint],
    candidate_roads: list[SlaMajorRoad],
    mapping: MajorRoadMapping,
    weight: float,
    *,
    dropped_far_targets: int = 0,
) -> MajorRoadAccessOutcome:
    """Same candidate and validation rules, using static routes with geometry.

    Candidates arrive nearest-first. They are routed in batches (see
    ``baseline_route_batches``: a nearest-plus-road-diverse first batch, then
    ``max_major_road_route_candidates`` at a time); a lone passing entry
    triggers exactly one more batch; a further batch is only requested when
    no candidate in the batches so far passed validation, up to
    ``major_road_max_route_candidate_batches``. A block whose nearest entries
    are all unreachable on OneMap's network therefore still finds a road, and
    a block that validates in the first batch costs exactly what it did before.
    """
    batches = baseline_route_batches(
        candidates, config.max_major_road_route_candidates, config.major_road_max_route_candidate_batches
    )
    routed: list[tuple[MajorRoadEntryPoint, RouteResult]] = []
    outcomes: list = []
    routed_points: list[MajorRoadEntryPoint] = []
    roads_by_identifier = {road.identifier: road for road in candidate_roads}
    validated: list = []
    rejected: list[dict[str, object]] = []
    batches_used = 0
    extra_batch_used = False
    for batch_index, batch in enumerate(batches):
        batches_used += 1
        calls = [
            RouteCall(
                key=(
                    f"major-road-baseline:{routing.provider_name}:{latitude:.6f}:{longitude:.6f}:"
                    f"{point.routing_coordinate[0]:.6f}:{point.routing_coordinate[1]:.6f}"
                ),
                call=lambda point=point: routing.get_baseline_driving_route(
                    (latitude, longitude), point.routing_coordinate
                ),
            )
            for point in batch
        ]
        batch_outcomes = run_bounded_route_calls(calls)
        outcomes.extend(batch_outcomes)
        routed_points.extend(batch)
        for point, outcome in zip(batch, batch_outcomes, strict=True):
            if outcome.result is None:
                rejected.append(
                    {
                        "sla_major_road_name": point.name,
                        "candidate_id": point.candidate_id,
                        "reason": "no_route_returned",
                        "catalogue_target_latitude": point.routing_coordinate[0],
                        "catalogue_target_longitude": point.routing_coordinate[1],
                    }
                )
                continue
            route = outcome.result
            routed.append((point, route))
            road = roads_by_identifier.get(point.major_road_id)
            if road is None:
                continue
            validation = validate_sustained_major_road_entry(route, road, point, config)
            if validation.valid:
                validated.append((point, route, validation))
                continue
            rejected.append(
                {
                    "sla_major_road_name": point.name,
                    "candidate_id": point.candidate_id,
                    "reason": validation.reason,
                    "catalogue_target_latitude": point.routing_coordinate[0],
                    "catalogue_target_longitude": point.routing_coordinate[1],
                    "routed_distance_metres": route.distance_metres,
                    "routed_duration_minutes": route.duration_minutes,
                    "sustained_overlap_metres": validation.sustained_overlap_metres,
                    "trailing_overlap_metres": validation.trailing_overlap_metres,
                    "route_end_shortfall_metres": validation.route_end_shortfall_metres,
                    "closest_approach_to_road_metres": validation.closest_approach_metres,
                    "route_points": validation.route_points,
                }
            )
        if validated:
            # A single passing entry may not be the best one: route one more batch
            # (if any remain) before stopping; two or more passing entries stop here.
            if len(validated) == 1 and not extra_batch_used and batch_index + 1 < len(batches):
                extra_batch_used = True
                continue
            break
    candidates = routed_points
    # Requests that returned nothing: ``retryable`` ones could succeed on a later
    # attempt (transient provider failure); a definitive "no route" answer
    # (RoutingUnavailableError) will not change, so it is final.
    failed_requests = sum(1 for outcome in outcomes if outcome.result is None)
    retryable_failed_requests = sum(
        1
        for outcome in outcomes
        if outcome.result is None and not isinstance(outcome.error, RoutingUnavailableError)
    )
    routing_counts = {
        "routing_failed_requests": failed_requests,
        "retryable_failed_requests": retryable_failed_requests,
    }
    if not routed:
        unsupported = retryable_failed_requests == 0
        result = (
            not_assessed(
                "major_road_access",
                weight,
                "The routing provider returned no baseline driving route to any valid Major Road entry.",
                limitations=[
                    "Failed candidate routes are discarded; no straight-line or other-provider fallback is used."
                ],
            )
            if unsupported
            else provider_error(
                "major_road_access",
                weight,
                "Baseline driving routes to Major Road entries could not be retrieved.",
            )
        )
        result.value = dict(routing_counts)
        return MajorRoadAccessOutcome(result, None, None, [])
    rejection_summary = {
        "candidates_considered": len(candidates),
        "route_batches_used": batches_used,
        "routed": len(routed),
        "validated": len(validated),
        "rejected": len(rejected),
        "catalogue_entries_dropped_target_far_from_road": dropped_far_targets,
        "rejection_reasons": dict(sorted(Counter(str(item["reason"]) for item in rejected).items())),
        **routing_counts,
    }
    if not validated:
        result = not_assessed(
            "major_road_access",
            weight,
            "Baseline routes reached candidate destinations but none showed sustained travel "
            "on the intended SLA Major Road.",
            limitations=[
                "Crossings, frontage roads and routes without usable geometry are rejected.",
                f"Rejection summary: {rejection_summary}",
            ],
        )
        result.evidence = rejected
        # Routes came back but none validated: final, unless some candidate
        # requests failed transiently (a failed one might have validated), in
        # which case the counts below mark the block as retryable incomplete.
        result.value = {"rejection_summary": rejection_summary, **routing_counts}
        return MajorRoadAccessOutcome(result, None, None, [])
    validated.sort(
        key=lambda item: (
            item[1].duration_minutes,
            item[1].distance_metres,
            item[0].major_road_id,
            item[0].candidate_id or item[0].node_id,
        )
    )
    selected_point, selected_route, selected_validation = validated[0]
    evidence = [
        {
            "selected": point == selected_point,
            "sla_major_road_name": point.name,
            "sla_major_road_id": point.major_road_id,
            "osm_entry_node": point.node_id,
            "candidate_id": point.candidate_id,
            "catalogue_target_latitude": point.routing_coordinate[0],
            "catalogue_target_longitude": point.routing_coordinate[1],
            "baseline_driving_distance_metres": route.distance_metres,
            "baseline_driving_duration_minutes": route.duration_minutes,
            "provider": route.provider,
            "traffic_aware": False,
            "retrieved_at": route.retrieved_at.isoformat() if route.retrieved_at else None,
            "encoded_polyline": route.encoded_polyline,
            "sustained_overlap_metres": validation.sustained_overlap_metres,
            "actual_access_latitude": validation.actual_access_latitude,
            "actual_access_longitude": validation.actual_access_longitude,
            "validation_reason": validation.reason,
            "route_end_shortfall_metres": validation.route_end_shortfall_metres,
        }
        for point, route, validation in validated
    ] + [{"selected": False, "rejected": True, **item} for item in rejected]
    result = ComponentResult(
        name="major_road_access",
        value={
            "measurement": BASELINE_MEASUREMENT,
            "provider": selected_route.provider,
            "traffic_aware": False,
            "selected_access_point": selected_point.name,
            "selected_major_road": selected_point.name,
            "routed_distance_metres": selected_route.distance_metres,
            "routed_duration_minutes": selected_route.duration_minutes,
            "baseline_duration_minutes": selected_route.duration_minutes,
            "actual_access_latitude": selected_validation.actual_access_latitude,
            "actual_access_longitude": selected_validation.actual_access_longitude,
            "catalogue_version": mapping.catalogue_version,
            "selected_entry": entry_point_to_dict(selected_point),
            "candidate_entries": [entry_point_to_dict(point) for point, _route, _validation in validated],
            "rejection_summary": rejection_summary,
        },
        score=_score_for_minutes(selected_route.duration_minutes),
        weight=weight,
        status=ComponentStatus.CALCULATED,
        explanation=(
            f"Baseline estimated driving time of about {selected_route.duration_minutes:.1f} min to a validated "
            f"entry onto SLA Major Road {selected_point.name}."
        ),
        strengths=[
            f"{len(validated)} candidate entr{'y' if len(validated) == 1 else 'ies'} "
            "passed SLA-road geometry validation."
        ],
        limitations=[
            "Baseline estimated driving time from OneMap; it is not an AM-peak or traffic-aware estimate.",
            "OSM topology supplies the entry hypothesis; route geometry validates sustained SLA-road entry.",
        ],
        evidence=evidence,
        source="SLA National Map Line Major_Road + versioned OSM topology catalogue + OneMap driving routes",
        provenance=Provenance.ROUTED_LIVE if selected_route.provider != "MOCK_ROUTING" else Provenance.MOCK_DEMO_DATA,
        confidence="medium",
    )
    return MajorRoadAccessOutcome(
        result,
        selected_point,
        selected_route,
        [point for point, _route, _validation in validated],
        (selected_validation.actual_access_latitude, selected_validation.actual_access_longitude)
        if selected_validation.actual_access_latitude is not None
        and selected_validation.actual_access_longitude is not None
        else None,
    )


def outcome_from_component(component: ComponentResult) -> MajorRoadAccessOutcome:
    """Rebuild the parts of a stored baseline result that paid evidence reuses."""
    value = component.value or {}
    selected = value.get("selected_entry")
    candidates = [entry_point_from_dict(item) for item in value.get("candidate_entries") or []]
    return MajorRoadAccessOutcome(
        component,
        entry_point_from_dict(selected) if selected else None,
        None,
        candidates,
    )
