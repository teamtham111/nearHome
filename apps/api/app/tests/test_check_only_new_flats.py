"""Going back and forward keeps every result, and only what is new is checked. Requires PostgreSQL."""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest

from app.services.flat_checks import RETRY_MISSING_AFTER, check_state
from app.tests.test_trips import GYM, WORK, Routes, client, places, routes, save_profile  # noqa: F401

needs_database = pytest.mark.skipif(not os.getenv("DATABASE_URL"), reason="DATABASE_URL required")
NOW = datetime(2026, 12, 27, 8, tzinfo=UTC)


def runs(**statuses: str) -> list[SimpleNamespace]:
    base = {"FAIR_PRICE": "SUCCEEDED", "GEOCODING": "SUCCEEDED", "PUBLIC_TRANSPORT": "SUCCEEDED"}
    return [
        SimpleNamespace(enrichment_type=kind, status=status, completed_at=NOW)
        for kind, status in (base | {"DRIVING_ACCESS": "SUCCEEDED"} | statuses).items()
        if status
    ]


def test_a_flat_is_new_until_its_price_check_settles():
    assert check_state([]) == "new"
    assert check_state(runs(FAIR_PRICE="QUEUED"), NOW) == "new"
    assert check_state(runs(FAIR_PRICE="UNAVAILABLE"), NOW) == "checked"


def test_a_check_that_never_ran_or_failed_a_while_ago_is_done_again():
    assert check_state(runs(DRIVING_ACCESS=""), NOW) == "incomplete"
    down = runs(PUBLIC_TRANSPORT="UNAVAILABLE")
    assert check_state(down, NOW + timedelta(minutes=5)) == "checked"
    assert check_state(down, NOW + RETRY_MISSING_AFTER + timedelta(minutes=1)) == "incomplete"


@pytest.fixture
def checked(client, routes, monkeypatch):  # noqa: F811
    """A comparison of two checked flats, and the addresses each later check looks at."""
    from app.api import routes as api_routes
    from app.services.enrichment_service import EnrichmentService

    monkeypatch.setattr(api_routes.settings, "job_execution_mode", "inline")
    asked: list[str] = []
    real = EnrichmentService._enrich_listing

    def spy(self, listing, *args, **kwargs):
        asked.append(listing.address)
        return real(self, listing, *args, **kwargs)

    monkeypatch.setattr(EnrichmentService, "_enrich_listing", spy)
    session = client.post("/api/v1/sessions").json()["session_id"]
    save_profile(client, session, [WORK])
    add_flat(client, session, 214)
    add_flat(client, session, 220)
    check(client, session)
    assert len(asked) == 2
    asked.clear()
    routes.asked.clear()
    return SimpleNamespace(id=session, asked=asked)


def add_flat(client, session: str, block: int) -> None:  # noqa: F811
    listing = {
        "address": f"{block} Bishan Street 23",
        "asking_price": 700000 + block,
        "flat_type": "4 ROOM",
        "floor_area_sqm": 90,
        "remaining_lease_years": 65,
    }
    assert client.post(f"/api/v1/sessions/{session}/listings/manual", json=listing).status_code == 201


def check(client, session: str) -> None:  # noqa: F811
    started = client.post(f"/api/v1/sessions/{session}/enrichment/start")
    assert started.status_code == 202, started.text
    assert started.json()["status"] == "completed", started.text


def states(client, session: str) -> list[str]:  # noqa: F811
    return [flat["check_state"] for flat in client.get(f"/api/v1/sessions/{session}").json()["listings"]]


def comparison(client, session: str) -> dict:  # noqa: F811
    return client.get(f"/api/v1/sessions/{session}/comparison").json()


@needs_database
def test_saving_the_same_priorities_keeps_every_result_and_trip_time(client, checked, routes):  # noqa: F811
    trip = places(client, checked.id)[0]["important_location_id"]
    before = comparison(client, checked.id)["journey_results"]

    save_profile(client, checked.id, [WORK])

    assert places(client, checked.id)[0]["important_location_id"] == trip
    after = comparison(client, checked.id)
    assert after["journey_results"] == before
    assert after["trips_to_time"] == []
    assert states(client, checked.id) == ["checked", "checked"]
    check(client, checked.id)
    assert checked.asked == []
    assert routes.asked == []


@needs_database
def test_only_an_added_flat_is_checked_and_it_waits_outside_the_comparison(client, checked, routes):  # noqa: F811
    add_flat(client, checked.id, 208)

    assert states(client, checked.id).count("new") == 1
    waiting = comparison(client, checked.id)
    assert waiting["listing_count"] == 2
    assert len({metric["listing_id"] for metric in waiting["immediate_metrics"]}) == 2
    # Timing a trip now must not guess where the unchecked flat is.
    client.post(f"/api/v1/sessions/{checked.id}/trips", json=GYM)
    assert [homes for _, homes, _ in routes.asked] in ([2], [])
    routes.asked.clear()

    check(client, checked.id)

    assert checked.asked == ["208 Bishan Street 23"]
    assert all(homes == 1 for _, homes, _ in routes.asked)
    done = comparison(client, checked.id)
    assert done["listing_count"] == 3
    assert len(done["journey_results"]) == 6
    work = places(client, checked.id)[0]["important_location_id"]
    assert sum(bool(j["is_fastest"]) for j in done["journey_results"] if j["important_location_id"] == work) >= 1


@needs_database
def test_a_trip_added_with_the_priorities_is_timed_on_its_own(client, checked, routes):  # noqa: F811
    save_profile(client, checked.id, [WORK, GYM | {"departure_time_local": "09:45"}])
    gym = places(client, checked.id)[1]["important_location_id"]
    assert comparison(client, checked.id)["trips_to_time"] == [gym]

    assert client.post(f"/api/v1/sessions/{checked.id}/trips/time-missing").json() == {"timed": 1}

    result = comparison(client, checked.id)
    assert result["trips_to_time"] == []
    assert len([j for j in result["journey_results"] if j["important_location_id"] == gym]) == 2
    assert checked.asked == []
    assert client.post(f"/api/v1/sessions/{checked.id}/trips/time-missing").json() == {"timed": 0}


@needs_database
def test_changing_a_trips_hour_drops_its_old_times(client, checked, routes):  # noqa: F811
    trip = places(client, checked.id)[0]["important_location_id"]

    save_profile(client, checked.id, [WORK | {"important_location_id": trip, "departure_time_local": "18:15"}])

    result = comparison(client, checked.id)
    assert result["journey_results"] == []
    assert result["trips_to_time"] == [trip]


@needs_database
def test_two_trips_to_one_place_keep_their_own_times(client, checked, routes):  # noqa: F811
    evening = WORK | {"label": "Work, evening", "departure_time_local": "18:15"}
    save_profile(client, checked.id, [WORK, evening])
    client.post(f"/api/v1/sessions/{checked.id}/trips/time-missing")
    ids = [place["important_location_id"] for place in places(client, checked.id)]

    # The first one is removed; the second is saved with its id.
    save_profile(client, checked.id, [evening | {"important_location_id": ids[1]}])

    assert [place["important_location_id"] for place in places(client, checked.id)] == [ids[1]]
    assert comparison(client, checked.id)["trips_to_time"] == []


@needs_database
def test_schools_are_measured_as_soon_as_they_are_saved(client, checked):  # noqa: F811
    body = {
        "max_budget": 700000,
        "priorities": [{"priority_type": "SPACE"}],
        "main_transport_mode": "BOTH",
        "important_locations": [WORK],
        "schools_matter": True,
        "named_schools": ["Catholic High School"],
    }
    assert client.put(f"/api/v1/sessions/{checked.id}/buyer-profile", json=body).status_code == 200

    schools = comparison(client, checked.id)["schools_by_listing"]
    assert len(schools) == 2
    assert all("Catholic High School" in flat["named_school_distances_km"] for flat in schools.values())
    assert states(client, checked.id) == ["checked", "checked"]
    assert checked.asked == []


@needs_database
def test_a_running_job_names_the_flats_it_is_checking(client, checked, monkeypatch):  # noqa: F811
    from uuid import UUID

    from app.db.session import SessionLocal
    from app.repositories.enrichment_job_repository import EnrichmentJobRepository
    from app.repositories.enrichment_repository import EnrichmentRepository

    add_flat(client, checked.id, 208)
    new = next(
        flat["listing_id"]
        for flat in client.get(f"/api/v1/sessions/{checked.id}").json()["listings"]
        if flat["check_state"] == "new"
    )
    with SessionLocal() as db:
        job, _ = EnrichmentJobRepository(db).create_or_get_active(UUID(checked.id))
        EnrichmentRepository(db).mark_runs_queued([UUID(new)])
        job_id = str(job.id)

    active = client.get(f"/api/v1/sessions/{checked.id}").json()["active_job"]
    assert active == {"job_id": job_id, "listing_ids": [new]}
