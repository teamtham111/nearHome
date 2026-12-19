"""Major-road entry validation: geometry rule, far-target filter, batch widening, diagnostics.

All geometry is synthetic. One degree of longitude near 1.3 N is about 111.3 km,
so 0.0001 degrees is roughly 11 m.
"""

from __future__ import annotations

from datetime import datetime

import pytest

from app.adapters.routing.base import RouteResult, RoutingProvider, RoutingUnavailableError
from app.adapters.transport_data.major_road_network import (
    MajorRoadEntryPoint,
    MajorRoadMapping,
    PrecomputedMajorRoad,
    SlaMajorRoad,
    SlaMajorRoadStore,
    SlaOsmMajorRoadMappingStore,
)
from app.domain.enums import ComponentStatus
from app.engines.driving.major_road_access import (
    baseline_route_batches,
    compute_major_road_access,
    diversify_by_road,
)
from app.engines.driving.major_road_geometry import validate_sustained_major_road_entry
from app.engines.transport_config import DrivingConfig
from app.tests.routing_helpers import _encode_polyline

ROAD_LAT = 1.3000
ROAD = SlaMajorRoad("sla-r", "Test Expressway", (((103.8000, ROAD_LAT), (103.8400, ROAD_LAT)),))
CONFIG = DrivingConfig()


def entry(target_lon: float, target_lat: float = ROAD_LAT, name: str = "Test Expressway") -> MajorRoadEntryPoint:
    return MajorRoadEntryPoint(
        name=name,
        major_road_id="sla-r",
        node_id=f"n-{target_lon:.5f}",
        latitude=target_lat,
        longitude=target_lon,
        matched_edge_ids=(),
        candidate_id=f"c-{target_lon:.5f}-{target_lat:.5f}",
        target_latitude=target_lat,
        target_longitude=target_lon,
    )


def route(points: list[tuple[float, float]]) -> RouteResult:
    return RouteResult(5.0, 1000, None, None, [], "TEST", None, None, False, encoded_polyline=_encode_polyline(points))


class TestValidator:
    def test_accepted_by_sustained_overlap(self) -> None:
        result = validate_sustained_major_road_entry(
            route([(ROAD_LAT, 103.8010), (ROAD_LAT, 103.8030)]), ROAD, entry(103.8030)
        )
        assert result.valid and result.reason == "sustained_aligned_sla_overlap"
        assert result.sustained_overlap_metres >= 60

    def test_accepted_by_trailing_overlap_plus_shortfall(self) -> None:
        # Joins the road from the south, runs ~50 m along it, and stops ~55 m before the target.
        result = validate_sustained_major_road_entry(
            route([(1.3030, 103.8040), (ROAD_LAT, 103.8040), (ROAD_LAT, 103.80445)]), ROAD, entry(103.8050)
        )
        assert result.valid
        assert result.reason == "aligned_overlap_reaches_target_within_end_shortfall"
        assert result.trailing_overlap_metres >= CONFIG.major_road_min_trailing_overlap_m
        assert 40 < result.route_end_shortfall_metres <= CONFIG.major_road_max_route_end_shortfall_m

    def test_accepted_short_run_that_hugs_the_road(self) -> None:
        # Eunos Link style: ~57 m aligned and ~2 m from the road, just under the 60 m run.
        lat = ROAD_LAT + 0.000018
        result = validate_sustained_major_road_entry(
            route([(lat, 103.8040), (lat, 103.80451)]), ROAD, entry(103.8150)
        )
        assert result.valid and result.reason == "sustained_aligned_sla_overlap_hugging_road"
        assert 55 <= result.sustained_overlap_metres < 60
        assert result.closest_approach_metres <= 5

    def test_rejected_short_run_on_a_parallel_road_19_m_away(self) -> None:
        # 19 m is outside the 18 m corridor: it never aligns, whatever its length.
        lat = ROAD_LAT + 0.000171
        result = validate_sustained_major_road_entry(
            route([(lat, 103.8040), (lat, 103.80451)]), ROAD, entry(103.8150)
        )
        assert not result.valid and result.reason == "no_sustained_sla_major_road_overlap"
        assert result.closest_approach_metres > 18

    def test_rejected_short_run_that_does_not_hug_the_road(self) -> None:
        # ~57 m aligned but the route runs 12 m off the road: inside the corridor, not close enough.
        lat = ROAD_LAT + 0.000108
        result = validate_sustained_major_road_entry(
            route([(lat, 103.8040), (lat, 103.80451)]), ROAD, entry(103.8150)
        )
        assert not result.valid
        assert 5 < result.closest_approach_metres <= 18

    def test_rejected_crossing(self) -> None:
        result = validate_sustained_major_road_entry(
            route([(1.2990, 103.8050), (1.3010, 103.8050)]), ROAD, entry(103.8050)
        )
        assert not result.valid and result.reason == "no_sustained_sla_major_road_overlap"
        assert result.trailing_overlap_metres == 0 and result.sustained_overlap_metres == 0

    def test_rejected_parallel_frontage_road_outside_the_buffer(self) -> None:
        # 33 m north of the road for 330 m: runs beside it, never on it.
        result = validate_sustained_major_road_entry(
            route([(1.30030, 103.8010), (1.30030, 103.8040)]), ROAD, entry(103.8040)
        )
        assert not result.valid
        assert result.closest_approach_metres is not None and result.closest_approach_metres > 18

    def test_rejected_when_shortfall_exceeds_the_maximum(self) -> None:
        # ~50 m aligned (passes the trailing minimum) but the target is ~220 m further on.
        result = validate_sustained_major_road_entry(
            route([(1.3030, 103.8040), (ROAD_LAT, 103.8040), (ROAD_LAT, 103.80445)]), ROAD, entry(103.8065)
        )
        assert result.route_end_shortfall_metres > CONFIG.major_road_max_route_end_shortfall_m
        assert not result.valid

    def test_rejected_when_trailing_run_is_too_short(self) -> None:
        # 30 m on the road then 55 m to the target: the former 20 m minimum accepted this.
        short = route([(1.3030, 103.8040), (ROAD_LAT, 103.8040), (ROAD_LAT, 103.80427)])
        assert not validate_sustained_major_road_entry(short, ROAD, entry(103.8047)).valid
        relaxed = DrivingConfig(major_road_min_trailing_overlap_m=20.0)
        assert validate_sustained_major_road_entry(short, ROAD, entry(103.8047), relaxed).valid

    def test_rejected_when_the_route_end_is_beside_the_road_not_on_it(self) -> None:
        # A side road 12 m north: inside the 18 m buffer and aligned, but not on the carriageway.
        beside = route([(1.30011, 103.8040), (1.30011, 103.80445)])
        assert not validate_sustained_major_road_entry(beside, ROAD, entry(103.8051)).valid
        assert validate_sustained_major_road_entry(
            beside, ROAD, entry(103.8051), DrivingConfig(major_road_end_max_road_distance_m=18.0)
        ).valid

    def test_rejected_when_the_gap_to_the_target_leaves_the_road(self) -> None:
        # Ends on the road after ~50 m but the target is ~100 m away at right angles to it.
        result = validate_sustained_major_road_entry(
            route([(1.3030, 103.8040), (ROAD_LAT, 103.8040), (ROAD_LAT, 103.80445)]),
            ROAD,
            entry(103.80445, target_lat=1.30090),
        )
        assert result.route_end_shortfall_metres <= CONFIG.major_road_max_route_end_shortfall_m
        assert not result.valid

    def test_diagnostics_are_populated_for_rejected_routes(self) -> None:
        result = validate_sustained_major_road_entry(
            route([(1.2990, 103.8050), (1.3010, 103.8050)]), ROAD, entry(103.8070)
        )
        assert result.route_points == 2
        assert result.route_end_shortfall_metres is not None and result.route_end_shortfall_metres > 100
        assert result.closest_approach_metres is not None


class _BatchProvider(RoutingProvider):
    """Baseline routes: along the road for ``good`` target longitudes, crossing it otherwise."""

    provider_name = "BATCH_STUB"

    def __init__(self, good: set[float]) -> None:
        self.good = good
        self.baseline_destinations: list[tuple[float, float]] = []
        self.driving_destinations: list[tuple[float, float]] = []

    def _route(self, destination: tuple[float, float]) -> RouteResult:
        lon = destination[1]
        if round(lon, 5) in self.good:
            return route([(ROAD_LAT, lon - 0.0015), (ROAD_LAT, lon)])
        return route([(1.2990, lon), (1.3010, lon)])

    def get_baseline_driving_route(self, origin, destination):  # type: ignore[no-untyped-def]
        self.baseline_destinations.append(destination)
        return self._route(destination)

    def get_driving_route(self, origin, destination, departure_time: datetime, traffic_aware: bool = True):  # type: ignore[no-untyped-def]
        self.driving_destinations.append(destination)
        return self._route(destination)

    def get_driving_alternatives(self, origin, destination, departure_time):  # type: ignore[no-untyped-def]
        return [self.get_driving_route(origin, destination, departure_time)]

    def get_walking_route(self, origin, destination):  # type: ignore[no-untyped-def]
        raise RoutingUnavailableError("n/a", self.provider_name)

    def get_transit_route(self, origin, destination, departure_time):  # type: ignore[no-untyped-def]
        raise RoutingUnavailableError("n/a", self.provider_name)

    def get_route_matrix(self, origins, destinations, mode, departure_time=None):  # type: ignore[no-untyped-def]
        raise RoutingUnavailableError("n/a", self.provider_name)


ORIGIN = (1.3004, 103.8000)
LONGITUDES = [round(103.8020 + 0.003 * i, 5) for i in range(9)]  # nearest first
BATCH = 3
BATCH_CONFIG = DrivingConfig(max_major_road_route_candidates=BATCH, major_road_max_route_candidate_batches=3)


def mapping_with(entries: list[MajorRoadEntryPoint]) -> MajorRoadMapping:
    road = PrecomputedMajorRoad("sla-r", "Test Expressway", (), tuple(entries), 1)
    return MajorRoadMapping("g", "s", "t", "test", 100.0, {"sla-r": road})


@pytest.fixture(autouse=True)
def _artifacts(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(SlaMajorRoadStore, "load", staticmethod(lambda: (ROAD,)))
    monkeypatch.setattr(
        SlaOsmMajorRoadMappingStore, "load", staticmethod(lambda: mapping_with([entry(lon) for lon in LONGITUDES]))
    )


def run(provider: _BatchProvider, *, baseline: bool = True, config: DrivingConfig = BATCH_CONFIG, entries=None):  # type: ignore[no-untyped-def]
    mapping = mapping_with(entries if entries is not None else [entry(lon) for lon in LONGITUDES])
    return compute_major_road_access(*ORIGIN, provider, config, mapping=mapping, baseline=baseline)


ONE_BATCH_CFG = DrivingConfig(max_major_road_route_candidates=BATCH, major_road_max_route_candidate_batches=1)


class TestBatchWidening:
    def test_no_extra_batch_when_the_first_batch_has_two_valid_entries(self) -> None:
        provider = _BatchProvider(good={LONGITUDES[1], LONGITUDES[2]})
        outcome = run(provider)
        assert outcome.result.status == ComponentStatus.CALCULATED
        assert len(provider.baseline_destinations) == BATCH
        assert outcome.result.value["rejection_summary"]["route_batches_used"] == 1

    def test_widens_to_the_next_batch_when_the_first_has_no_valid_entry(self) -> None:
        provider = _BatchProvider(good={LONGITUDES[4]})
        outcome = run(provider)
        assert outcome.result.status == ComponentStatus.CALCULATED
        # One passing entry in batch 2 triggers exactly one more batch.
        assert len(provider.baseline_destinations) == 3 * BATCH
        assert outcome.result.value["rejection_summary"]["route_batches_used"] == 3
        assert (
            outcome.selected_point is not None
            and round(outcome.selected_point.routing_coordinate[1], 5) == LONGITUDES[4]
        )

    def test_a_lone_passing_entry_routes_one_more_batch_and_can_be_beaten(self) -> None:
        provider = _BatchProvider(good={LONGITUDES[1], LONGITUDES[4]})
        outcome = run(provider)
        assert len(provider.baseline_destinations) == 2 * BATCH
        assert len(outcome.candidate_points) == 2  # the entry found by the extra batch was validated too
        assert outcome.result.value["rejection_summary"]["route_batches_used"] == 2

    def test_lone_entry_does_not_widen_past_the_configured_batches(self) -> None:
        provider = _BatchProvider(good={LONGITUDES[1]})
        run(provider, config=ONE_BATCH_CFG)
        assert len(provider.baseline_destinations) == BATCH

    def test_the_extra_batch_is_used_at_most_once(self) -> None:
        provider = _BatchProvider(good={LONGITUDES[1]})
        run(provider)
        assert len(provider.baseline_destinations) == 2 * BATCH  # batch 1 + one extra, not all three

    def test_stops_at_the_configured_number_of_batches(self) -> None:
        provider = _BatchProvider(good=set())
        outcome = run(provider)
        assert outcome.result.status == ComponentStatus.NOT_ASSESSED
        assert len(provider.baseline_destinations) == 3 * BATCH
        assert outcome.result.value["rejection_summary"]["route_batches_used"] == 3

    def test_paid_path_never_widens(self) -> None:
        provider = _BatchProvider(good={LONGITUDES[7]})  # only a far entry is valid
        outcome = run(provider, baseline=False)
        assert outcome.result.status == ComponentStatus.NOT_ASSESSED
        assert provider.baseline_destinations == []
        assert {round(d[1], 5) for d in provider.driving_destinations} <= set(LONGITUDES[:BATCH])


class TestFarTargetFilter:
    def test_target_far_from_its_road_is_never_routed(self) -> None:
        far = entry(103.8001, target_lat=1.30090)  # ~100 m north of the road, nearest to the origin
        provider = _BatchProvider(good={LONGITUDES[0]})
        outcome = run(provider, entries=[far, *[entry(lon) for lon in LONGITUDES]])
        assert (far.target_latitude, far.target_longitude) not in provider.baseline_destinations
        assert outcome.result.value["rejection_summary"]["catalogue_entries_dropped_target_far_from_road"] == 1

    def test_target_within_the_limit_is_kept(self) -> None:
        near = entry(103.8001, target_lat=1.30030)  # ~33 m from the road (limit is 50 m)
        provider = _BatchProvider(good=set())
        outcome = run(provider, entries=[near, *[entry(lon) for lon in LONGITUDES]])
        assert (near.target_latitude, near.target_longitude) in provider.baseline_destinations
        assert outcome.result.value["rejection_summary"]["catalogue_entries_dropped_target_far_from_road"] == 0


class TestStoredRejectionDiagnostics:
    def test_rejected_candidates_keep_their_geometry_diagnostics(self) -> None:
        outcome = run(_BatchProvider(good=set()))
        summary = outcome.result.value["rejection_summary"]
        assert summary["candidates_considered"] == 3 * BATCH
        assert summary["routed"] == 3 * BATCH and summary["validated"] == 0 and summary["rejected"] == 3 * BATCH
        assert summary["rejection_reasons"] == {"no_sustained_sla_major_road_overlap": 3 * BATCH}
        assert any("Rejection summary" in item for item in outcome.result.limitations)
        first = outcome.result.evidence[0]
        for key in (
            "reason",
            "catalogue_target_latitude",
            "routed_distance_metres",
            "sustained_overlap_metres",
            "trailing_overlap_metres",
            "route_end_shortfall_metres",
            "closest_approach_to_road_metres",
            "route_points",
        ):
            assert key in first

    def test_unrouted_candidates_are_recorded_with_their_reason(self) -> None:
        class NoRoute(_BatchProvider):
            def get_baseline_driving_route(self, origin, destination):  # type: ignore[no-untyped-def]
                raise RoutingUnavailableError("no route", self.provider_name)

        outcome = run(NoRoute(good=set()))
        assert outcome.result.status == ComponentStatus.NOT_ASSESSED


def road_entry(road_id: str, name: str, lon: float, lat: float) -> MajorRoadEntryPoint:
    return MajorRoadEntryPoint(
        name=name,
        major_road_id=road_id,
        node_id=f"{road_id}-{lon:.5f}",
        latitude=lat,
        longitude=lon,
        matched_edge_ids=(),
        candidate_id=f"{road_id}-{lon:.5f}-{lat:.5f}",
        target_latitude=lat,
        target_longitude=lon,
    )


class TestRoadDiverseBatches:
    def test_first_batch_covers_every_road_before_repeating_one(self) -> None:
        a = [road_entry("a", "A", 103.80 + 0.001 * i, 1.30) for i in range(5)]
        b = [road_entry("b", "B", 103.85 + 0.001 * i, 1.30) for i in range(2)]
        c = [road_entry("c", "C", 103.90, 1.30)]
        nearest_first = [*a, *b, *c]  # every A entry is nearer than any B or C entry
        ordered = diversify_by_road(nearest_first)
        assert [p.major_road_id for p in ordered[:3]] == ["a", "b", "c"]
        assert [p.major_road_id for p in ordered[:6]] == ["a", "b", "c", "a", "b", "a"]
        assert len(ordered) == len(nearest_first)
        assert {p.candidate_id for p in ordered} == {p.candidate_id for p in nearest_first}

    def test_nearest_first_within_a_road_and_roads_ordered_by_nearest_entry(self) -> None:
        a = [road_entry("a", "A", 103.80 + 0.001 * i, 1.30) for i in range(3)]
        b = [road_entry("b", "B", 103.85 + 0.001 * i, 1.30) for i in range(3)]
        ordered = diversify_by_road([*a, *b])
        assert [p for p in ordered if p.major_road_id == "a"] == a
        assert [p for p in ordered if p.major_road_id == "b"] == b
        assert ordered[0].major_road_id == "a"  # road A holds the nearest entry overall

    def test_single_road_order_is_unchanged(self) -> None:
        only = [entry(lon) for lon in LONGITUDES]
        assert diversify_by_road(only) == only
        assert diversify_by_road([]) == []

    def test_first_batch_is_the_deduplicated_union_in_nearest_first_order(self) -> None:
        a = [road_entry("a", "A", 103.80 + 0.001 * i, 1.30) for i in range(5)]
        b = [road_entry("b", "B", 103.85 + 0.001 * i, 1.30) for i in range(3)]
        nearest_first = [*a, *b]
        batches = baseline_route_batches(nearest_first, 3, 3)
        # nearest 3 = a0..a2; diverse top 3 = a0, b0, a1 -> union a0, a1, a2, b0
        assert [p.candidate_id for p in batches[0]] == [p.candidate_id for p in [a[0], a[1], a[2], b[0]]]
        assert len(batches[0]) == len({p.candidate_id for p in batches[0]})  # deduplicated
        flat = [p.candidate_id for batch in batches for p in batch]
        assert sorted(flat) == sorted(p.candidate_id for p in nearest_first)  # nothing lost or repeated
        assert len(batches[0]) <= 2 * 3

    def test_later_batches_are_plain_nearest_first(self) -> None:
        a = [road_entry("a", "A", 103.80 + 0.001 * i, 1.30) for i in range(8)]
        b = [road_entry("b", "B", 103.90 + 0.001 * i, 1.30) for i in range(2)]
        nearest_first = [*a, *b]  # B is far; diverse order would pull b1 forward
        batches = baseline_route_batches(nearest_first, 3, 5)
        later = [p.candidate_id for batch in batches[1:] for p in batch]
        expected = [p.candidate_id for p in nearest_first if p not in batches[0]]
        assert later == expected
        assert sorted(later + [p.candidate_id for p in batches[0]]) == sorted(p.candidate_id for p in nearest_first)

    def test_first_batch_is_plain_when_one_road(self) -> None:
        only = [entry(lon) for lon in LONGITUDES]
        batches = baseline_route_batches(only, BATCH, 3)
        assert batches[0] == only[:BATCH]
        assert batches[1] == only[BATCH : 2 * BATCH]

    def test_batch_count_is_capped(self) -> None:
        only = [entry(lon) for lon in LONGITUDES]
        assert len(baseline_route_batches(only, BATCH, 2)) == 2
        assert baseline_route_batches([], BATCH, 2) == []

    def test_baseline_first_batch_routes_to_a_second_road_without_extra_requests(self) -> None:
        other = SlaMajorRoad("sla-s", "Other Road", (((103.8000, 1.3030), (103.8400, 1.3030)),))
        road_s = [road_entry("sla-s", "Other Road", lon, 1.3030) for lon in (103.8021, 103.8051)]
        provider = _BatchProvider(good=set())
        mapping = MajorRoadMapping(
            "g",
            "s",
            "t",
            "test",
            100.0,
            {
                "sla-r": PrecomputedMajorRoad(
                    "sla-r", "Test Expressway", (), tuple(entry(lon) for lon in LONGITUDES), 1
                ),
                "sla-s": PrecomputedMajorRoad("sla-s", "Other Road", (), tuple(road_s), 1),
            },
        )
        one_batch = DrivingConfig(max_major_road_route_candidates=BATCH, major_road_max_route_candidate_batches=1)
        compute_major_road_access(
            *ORIGIN, provider, one_batch, roads=(ROAD, other), mapping=mapping, baseline=True
        )
        assert BATCH <= len(provider.baseline_destinations) <= 2 * BATCH  # union of nearest and diverse top N
        routed_lons = {round(d[1], 5) for d in provider.baseline_destinations}
        assert routed_lons & {103.8021, 103.8051}, "a second road must be routed in the first batch"
        assert LONGITUDES[0] in routed_lons  # the nearest entry overall is still routed first

    def test_paid_path_keeps_plain_nearest_first(self) -> None:
        provider = _BatchProvider(good=set())
        run(provider, baseline=False)
        assert {round(d[1], 5) for d in provider.driving_destinations} == set(LONGITUDES[:BATCH])


class _FailingProvider(_BatchProvider):
    """Baseline routes whose requests fail (transiently or definitively) for chosen longitudes."""

    def __init__(
        self,
        good: set[float],
        transient: frozenset[float] = frozenset(),
        no_route: frozenset[float] = frozenset(),
    ) -> None:
        super().__init__(good)
        self.transient = transient
        self.no_route = no_route

    def get_baseline_driving_route(self, origin, destination):  # type: ignore[no-untyped-def]
        from app.adapters.routing.base import RoutingProviderError

        lon = round(destination[1], 5)
        if lon in self.transient:
            raise RoutingProviderError("boom", self.provider_name)
        if lon in self.no_route:
            raise RoutingUnavailableError("no route", self.provider_name)
        return super().get_baseline_driving_route(origin, destination)


ALL_LONGS = set(LONGITUDES)
ONE_BATCH = DrivingConfig(max_major_road_route_candidates=BATCH, major_road_max_route_candidate_batches=1)


class TestBaselineRoutingFailureCounts:
    """What the stored component says about failed requests, for the incomplete/retry rule."""

    def test_all_requests_failing_transiently_is_a_retryable_provider_error(self) -> None:
        outcome = run(_FailingProvider(good=set(), transient=frozenset(ALL_LONGS)))
        assert outcome.result.status == ComponentStatus.PROVIDER_ERROR
        assert outcome.result.value["retryable_failed_requests"] == 3 * BATCH
        assert outcome.result.value["routing_failed_requests"] == 3 * BATCH

    def test_all_requests_definitively_unroutable_is_final(self) -> None:
        outcome = run(_FailingProvider(good=set(), no_route=frozenset(ALL_LONGS)))
        assert outcome.result.status == ComponentStatus.NOT_ASSESSED
        assert outcome.result.value["retryable_failed_requests"] == 0
        assert outcome.result.value["routing_failed_requests"] == 3 * BATCH

    def test_routes_returned_but_none_validated_is_final(self) -> None:
        outcome = run(_FailingProvider(good=set()), config=ONE_BATCH)
        assert outcome.result.status == ComponentStatus.NOT_ASSESSED
        assert outcome.result.value["retryable_failed_requests"] == 0

    def test_nothing_validated_with_a_transient_failure_among_the_requests_is_retryable(self) -> None:
        outcome = run(_FailingProvider(good=set(), transient=frozenset({LONGITUDES[0]})), config=ONE_BATCH)
        assert outcome.result.status == ComponentStatus.NOT_ASSESSED
        assert outcome.result.value["retryable_failed_requests"] == 1
        assert outcome.result.value["rejection_summary"]["routed"] == BATCH - 1

    def test_a_validated_entry_is_final_even_if_some_requests_failed(self) -> None:
        outcome = run(_FailingProvider(good={LONGITUDES[1]}, transient=frozenset({LONGITUDES[0]})), config=ONE_BATCH)
        assert outcome.result.status == ComponentStatus.CALCULATED
        assert outcome.result.value["rejection_summary"]["retryable_failed_requests"] == 1
