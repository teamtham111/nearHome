from app.jobs.revalidate_baseline import newly_valid


def item(sustained: float, approach: float | None, reason: str = "no_sustained_sla_major_road_overlap") -> dict:
    return {
        "reason": reason,
        "candidate_id": "c",
        "sustained_overlap_metres": sustained,
        "closest_approach_to_road_metres": approach,
    }


def test_near_band_that_hugs_the_road_is_accepted() -> None:
    accepted, unclear = newly_valid([item(56.4, 2.5)])
    assert len(accepted) == 1 and not unclear


def test_parallel_road_or_short_run_stays_rejected() -> None:
    accepted, unclear = newly_valid(
        [item(57.0, 19.0), item(45.2, 2.0), item(60.0, 1.0), item(56.0, 2.0, "no_route_returned")]
    )
    assert not accepted and not unclear


def test_missing_closest_approach_is_listed_not_guessed() -> None:
    accepted, unclear = newly_valid([item(57.0, None)])
    assert not accepted and len(unclear) == 1
