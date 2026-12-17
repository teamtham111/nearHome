"""Route flexibility from a self-hosted OSRM: are there practical, genuinely different ways out?

For one block the engine asks OSRM (car profile, OpenStreetMap free-flow times)
for the fastest route plus alternatives to four destinations: the block's own
selected baseline major-road entry and three fixed regional destinations.
Each alternative is judged against the fastest route to the same destination:

- practical: no more than ``practical_time_ratio`` times the fastest time;
- independent: practical and shares less than ``independent_max_overlap`` of
  its length with the fastest route (symmetric 25 m polyline buffer overlap).

Ranked measurement (``drive_route_flexibility_extra_minutes``): the mean over
the four destinations of each destination's best independent extra minutes. A
destination with no independent practical alternative counts as
``practical_time_ratio - 1`` (0.3) times its fastest minutes, the gap to the
practical limit; this is a disclosed stand-in, not a measurement. A block with
no independent practical alternative to any destination is "worst". Everything else
(alternative counts per destination, overlap, roads used) is evidence only.
OSM times are free-flow, never traffic-aware.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import asdict, dataclass
from statistics import fmean
from typing import Any

from app.adapters.routing.base import RouteResult, RoutingProvider, RoutingUnavailableError
from app.domain.enums import ComponentStatus, Provenance
from app.domain.transport_models import ComponentResult, not_assessed
from app.networks.route_overlap import symmetric_geometric_overlap

COMPONENT_NAME = "route_flexibility_osm"


@dataclass(frozen=True)
class RouteFlexibilityConfig:
    practical_time_ratio: float = 1.3
    independent_max_overlap: float = 0.5
    # A road counts as "used" by a route only if it carries at least this much of it.
    min_road_metres: float = 500.0
    weight: float = 0.0
    destinations: tuple[tuple[str, float, float], ...] = (
        ("CBD (Raffles Place)", 1.2840, 103.8514),
        ("Jurong East", 1.3331, 103.7436),
        ("Tampines", 1.3541, 103.9437),
    )


FLEX_CONFIG = RouteFlexibilityConfig()


def config_signature() -> dict[str, Any]:
    return asdict(FLEX_CONFIG)


def _score_for_extra_minutes(minutes: float) -> float:
    if minutes <= 2:
        return 90.0
    if minutes <= 5:
        return 75.0
    if minutes <= 10:
        return 60.0
    return 45.0


def _roads_used(route: RouteResult, min_metres: float) -> set[str]:
    metres: dict[str, float] = defaultdict(float)
    for step in route.route_steps:
        name = step.instruction.strip()
        if name:
            metres[name] += step.distance_metres
    return {name for name, total in metres.items() if total >= min_metres}


def evaluate_destination(
    label: str, routes: list[RouteResult], config: RouteFlexibilityConfig = FLEX_CONFIG
) -> dict[str, Any]:
    """Classify the alternatives to one destination; routes are fastest-first."""
    primary, *alternatives = routes
    limit = primary.duration_minutes * config.practical_time_ratio
    practical = [alt for alt in alternatives if alt.duration_minutes <= limit]
    details: list[dict[str, Any]] = []
    roads = _roads_used(primary, config.min_road_metres)
    best_extra: float | None = None
    for alt in practical:
        overlap = symmetric_geometric_overlap(primary, alt)
        extra = round(alt.duration_minutes - primary.duration_minutes, 2)
        independent = overlap is not None and overlap < config.independent_max_overlap
        details.append({"overlap": overlap, "extra_minutes": extra, "independent": independent})
        roads |= _roads_used(alt, config.min_road_metres)
        if independent and (best_extra is None or extra < best_extra):
            best_extra = extra
    return {
        "destination": label,
        "fastest_minutes": primary.duration_minutes,
        "alternatives_returned": len(alternatives),
        "practical_alternatives": len(practical),
        "independent_alternatives": sum(1 for item in details if item["independent"]),
        "alternatives": details,
        "best_independent_extra_minutes": best_extra,
        "distinct_roads_used": len(roads),
        "roads": sorted(roads),
    }


def compute_route_flexibility_osm(
    latitude: float,
    longitude: float,
    routing: RoutingProvider,
    entry: tuple[str, float, float],
    config: RouteFlexibilityConfig = FLEX_CONFIG,
) -> ComponentResult:
    """Route flexibility from one block. ``entry`` is (name, lat, lng) of its selected baseline entry.

    A request failure (OSRM down, bad response) raises, so nothing is stored and a rerun retries;
    only a definitive "no route" answer counts as no route to that destination.
    """
    targets = [(f"Selected entry: {entry[0]}", entry[1], entry[2]), *config.destinations]
    per_destination: list[dict[str, Any]] = []
    unroutable: list[str] = []
    for label, lat, lng in targets:
        try:
            routes = routing.get_driving_alternatives((latitude, longitude), (lat, lng), None)  # type: ignore[arg-type]
        except RoutingUnavailableError:
            unroutable.append(label)
            continue
        per_destination.append(evaluate_destination(label, routes, config))
    if not per_destination:
        return not_assessed(COMPONENT_NAME, config.weight, "OSRM found no driving route to any destination.")

    slack = config.practical_time_ratio - 1.0
    contributions: list[float] = []
    missing: list[str] = []
    for item in per_destination:
        extra = item["best_independent_extra_minutes"]
        if extra is None:
            missing.append(item["destination"])
            extra = round(item["fastest_minutes"] * slack, 2)
        contributions.append(extra)
    independent_destinations = len(per_destination) - len(missing)
    evidence = [
        *per_destination,
        *({"destination": label, "no_route": True} for label in unroutable),
    ]
    all_roads = {road for item in per_destination for road in item["roads"]}
    value: dict[str, Any] = {
        "destinations_routed": len(per_destination),
        "destinations_unroutable": len(unroutable),
        "destinations_with_independent_alternative": independent_destinations,
        "practical_alternatives": sum(item["practical_alternatives"] for item in per_destination),
        "independent_alternatives": sum(item["independent_alternatives"] for item in per_destination),
        "distinct_roads_used": len(all_roads),
        "provider": routing.provider_name,
        "traffic_aware": False,
    }
    limitations = [
        "OpenStreetMap free-flow driving times from a self-hosted OSRM; not traffic-aware.",
        "OSRM returns at most three alternatives per destination; others may exist.",
    ]
    if independent_destinations == 0:
        value["no_independent_alternative"] = True
        return ComponentResult(
            name=COMPONENT_NAME,
            value=value,
            score=30.0,
            weight=config.weight,
            status=ComponentStatus.CALCULATED,
            explanation="No practical, independent alternative route was found to any destination.",
            limitations=limitations,
            evidence=evidence,
            source="OSRM (self-hosted, OpenStreetMap) driving alternatives",
            provenance=Provenance.ROUTED_LIVE,
            confidence="medium",
        )
    best_extra = round(fmean(contributions), 2)
    value["extra_minutes_best_independent_alternative"] = best_extra
    if missing:
        limitations.append(
            f"{len(missing)} destination(s) had no independent practical alternative; each counts as "
            f"{slack:g} x its fastest time in the average."
        )
    value["destinations_without_independent_alternative"] = missing
    return ComponentResult(
        name=COMPONENT_NAME,
        value=value,
        score=_score_for_extra_minutes(best_extra),
        weight=config.weight,
        status=ComponentStatus.CALCULATED,
        explanation=(
            f"Independent practical alternatives exist to {independent_destinations} of {len(per_destination)} "
            f"destinations; on average the best adds {best_extra:.1f} min."
        ),
        limitations=limitations,
        evidence=evidence,
        source="OSRM (self-hosted, OpenStreetMap) driving alternatives",
        provenance=Provenance.ROUTED_LIVE,
        confidence="medium",
    )
