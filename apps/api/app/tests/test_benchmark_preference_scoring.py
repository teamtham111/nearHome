"""Buyer-fit scoring ranks from the block's separate benchmark percentiles when they exist."""

from __future__ import annotations

from uuid import uuid4

from app.domain.enums import MainTransportMode, PriorityType
from app.domain.models import BuyerProfile, ConfirmedListing, build_priorities
from app.engines.preference_scoring import PreferenceScoringEngine


def _listing(price: float = 650_000) -> ConfirmedListing:
    return ConfirmedListing(
        listing_id=uuid4(),
        session_id=uuid4(),
        display_name="Flat",
        asking_price=price,
        floor_area_sqm=90.0,
        address="1 Test Street",
        flat_type="4 ROOM",
    )


def _profile(*types: PriorityType) -> BuyerProfile:
    return BuyerProfile(
        max_budget=700_000,
        priorities=build_priorities([(t, None) for t in types]),
        main_transport_mode=MainTransportMode.MAINLY_PUBLIC_TRANSPORT,
    )


def _bench(feature_set: str, pcts: dict[str, float]) -> dict:
    return {
        "measurements": [
            {
                "key": key,
                "feature_set": feature_set,
                "value_status": "measured",
                "national": {"status": "available", "better_than_pct": pct},
            }
            for key, pct in pcts.items()
        ]
    }


PT = {"pt_access_cost_minutes": 90, "pt_direct_bus_corridors": 80, "pt_mrt_stations_within_30_min": 70}


def test_beating_another_home_on_every_percentile_beats_it_despite_old_composite() -> None:
    a, b = _listing(), _listing()
    profile = _profile(PriorityType.PUBLIC_TRANSPORT)
    # The old composite says B is better; every percentile says A is better.
    fields = {
        a.listing_id: {"public_transport": {"overall_score": 50}},
        b.listing_id: {"public_transport": {"overall_score": 95}},
    }
    benchmarks = {
        str(a.listing_id): _bench("public_transport", PT),
        str(b.listing_id): _bench("public_transport", {k: v - 40 for k, v in PT.items()}),
    }
    scores = {
        s.listing_id: s
        for s in PreferenceScoringEngine.score(
            [a, b],
            [a.listing_id, b.listing_id],
            profile,
            [],
            enriched_fields_by_listing=fields,
            benchmarks_by_listing=benchmarks,
        )
    }
    assert scores[a.listing_id].overall_fit_score > scores[b.listing_id].overall_fit_score
    assert scores[a.listing_id].score_basis == {profile.priorities[0].identifier: "benchmark_percentiles"}
    used = scores[a.listing_id].benchmark_percentiles[profile.priorities[0].identifier]
    assert set(used) == set(PT)  # each measurement kept separate


def test_falls_back_to_composite_and_says_so_when_no_benchmark() -> None:
    a = _listing()
    profile = _profile(PriorityType.PUBLIC_TRANSPORT)
    fields = {a.listing_id: {"public_transport": {"overall_score": 64}}}
    (score,) = PreferenceScoringEngine.score(
        [a], [a.listing_id], profile, [], enriched_fields_by_listing=fields, benchmarks_by_listing={}
    )
    assert score.overall_fit_score == 64
    assert score.score_basis == {profile.priorities[0].identifier: "composite_fallback"}


def test_unavailable_measurement_is_skipped_not_zero() -> None:
    a = _listing()
    profile = _profile(PriorityType.PUBLIC_TRANSPORT)
    bench = _bench("public_transport", {"pt_access_cost_minutes": 80, "pt_direct_bus_corridors": 60})
    bench["measurements"].append(
        {
            "key": "pt_mrt_stations_within_30_min",
            "feature_set": "public_transport",
            "value_status": "unavailable",
            "national": {"status": "unavailable"},
        }
    )
    (score,) = PreferenceScoringEngine.score(
        [a],
        [a.listing_id],
        profile,
        [],
        enriched_fields_by_listing={},
        benchmarks_by_listing={str(a.listing_id): bench},
    )
    assert score.overall_fit_score == 70


def test_the_counts_of_areas_replace_the_older_bus_corridor_counts() -> None:
    a, b = _listing(), _listing()
    older = {"pt_direct_bus_corridors": 60, "pt_one_transfer_bus_corridors": 10}
    areas = {"pt_direct_bus_areas_within_60_min": 50, "pt_bus_areas_within_60_min": 80}
    scores = PreferenceScoringEngine.score(
        [a, b],
        [a.listing_id, b.listing_id],
        _profile(PriorityType.PUBLIC_TRANSPORT),
        [],
        enriched_fields_by_listing={},
        benchmarks_by_listing={
            str(a.listing_id): _bench("public_transport", {**older, **areas}),
            str(b.listing_id): _bench("public_transport", older),  # no counts of areas yet
        },
    )
    assert {s.listing_id: s.overall_fit_score for s in scores} == {a.listing_id: 65, b.listing_id: 35}


def test_driving_averages_its_three_percentiles_and_ignores_other_measurements() -> None:
    a = _listing()
    profile = _profile(PriorityType.DRIVING)
    bench = {
        "measurements": [
            *_bench("public_transport", PT)["measurements"],
            *_bench(
                "driving_baseline", {"drive_major_road_baseline_minutes": 40, "drive_next_road_extra_minutes": 90}
            )["measurements"],
            *_bench("driving_peak_delay", {"drive_peak_delay_minutes": 20})["measurements"],
            *_bench("driving_route_flexibility", {"drive_route_flexibility_extra_minutes": 100})["measurements"],
        ]
    }
    (score,) = PreferenceScoringEngine.score(
        [a],
        [a.listing_id],
        profile,
        [],
        enriched_fields_by_listing={},
        benchmarks_by_listing={str(a.listing_id): bench},
    )
    assert score.overall_fit_score == 50


def test_mixed_availability_uses_the_composite_for_every_listing_in_that_priority() -> None:
    a, b = _listing(), _listing()
    profile = _profile(PriorityType.PUBLIC_TRANSPORT)
    fields = {
        a.listing_id: {"public_transport": {"overall_score": 60}},
        b.listing_id: {"public_transport": {"overall_score": 80}},
    }
    benchmarks = {str(a.listing_id): _bench("public_transport", PT)}  # only A has percentiles
    scores = {
        s.listing_id: s
        for s in PreferenceScoringEngine.score(
            [a, b],
            [a.listing_id, b.listing_id],
            profile,
            [],
            enriched_fields_by_listing=fields,
            benchmarks_by_listing=benchmarks,
        )
    }
    pid = profile.priorities[0].identifier
    assert scores[a.listing_id].overall_fit_score == 60 and scores[b.listing_id].overall_fit_score == 80
    assert scores[a.listing_id].score_basis == {pid: "composite_fallback"}
    assert scores[b.listing_id].score_basis == {pid: "composite_fallback"}
    assert scores[a.listing_id].benchmark_percentiles == {}


def test_a_listing_without_a_value_does_not_block_percentiles_for_the_others() -> None:
    a, b = _listing(), _listing()
    profile = _profile(PriorityType.PUBLIC_TRANSPORT)
    fields = {a.listing_id: {"public_transport": {"overall_score": 60}}}  # B has no composite at all
    benchmarks = {str(a.listing_id): _bench("public_transport", PT)}
    scores = {
        s.listing_id: s
        for s in PreferenceScoringEngine.score(
            [a, b],
            [a.listing_id, b.listing_id],
            profile,
            [],
            enriched_fields_by_listing=fields,
            benchmarks_by_listing=benchmarks,
        )
    }
    assert scores[a.listing_id].score_basis == {profile.priorities[0].identifier: "benchmark_percentiles"}


def test_scores_every_rerankable_priority_without_changing_the_chosen_ones() -> None:
    a, b = _listing(600_000), _listing(690_000)
    profile = _profile(PriorityType.AFFORDABILITY)
    fields = {
        a.listing_id: {"public_transport": {"overall_score": 50}, "schools": {"score": 30}},
        b.listing_id: {"public_transport": {"overall_score": 70}, "schools": {"score": 60}},
    }
    benchmarks = {
        str(a.listing_id): _bench("public_transport", PT),
        str(b.listing_id): _bench("public_transport", {k: v - 40 for k, v in PT.items()}),
    }
    scores = {
        s.listing_id: s
        for s in PreferenceScoringEngine.score(
            [a, b],
            [a.listing_id, b.listing_id],
            profile,
            [],
            enriched_fields_by_listing=fields,
            benchmarks_by_listing=benchmarks,
        )
    }
    first = scores[a.listing_id]
    # Only the chosen priority counts towards the fit score.
    assert set(first.sub_scores) == {"AFFORDABILITY"}
    assert set(first.raw_values) == {"AFFORDABILITY"}
    assert first.all_priority_scores["AFFORDABILITY"] == first.sub_scores["AFFORDABILITY"]
    # Unchosen priorities are scored on the same scales, percentiles included.
    assert first.all_priority_scores["PUBLIC_TRANSPORT"] == 80.0
    assert scores[b.listing_id].all_priority_scores["SCHOOLS"] == 60.0
    assert "SPACE" in first.all_priority_scores
    assert "DRIVING" not in first.all_priority_scores  # no data, no score
