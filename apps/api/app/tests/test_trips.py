"""Trips added, changed and removed on the comparison page. Requires PostgreSQL (skipped if unavailable)."""

from __future__ import annotations

import os
import random
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from app.adapters.base import RouteMatrixElement, RouteMatrixResult

pytestmark = pytest.mark.skipif(not os.getenv("DATABASE_URL"), reason="DATABASE_URL required for integration tests")

GYM = {
    "label": "Gym",
    "place_id": "onemap-gym",
    "formatted_address": "1 PUNGGOL PLACE SINGAPORE 828845",
    "latitude": 1.4045,
    "longitude": 103.9021,
    "usual_day_type": "WEEKEND",
    "departure_time_local": "09:30",
    "transport_mode": "PUBLIC_TRANSPORT",
}
EVENING = {"usual_day_type": "WEEKDAY", "departure_time_local": "18:15", "transport_mode": "PUBLIC_TRANSPORT"}
WORK = GYM | {
    "label": "Work",
    "place_id": "onemap-work",
    "latitude": 1.284,
    "longitude": 103.8515,
    "usual_day_type": "WEEKDAY",
    "departure_time_local": "08:00",
    "transport_mode": "PUBLIC_TRANSPORT",
}


class Routes:
    """Answers every home, and remembers what was asked."""

    provider = provider_name = "FAKE"
    gives_routes = True

    def __init__(self) -> None:
        self.asked: list[tuple[str, int, datetime]] = []
        self.fails = False
        self.route = {"ways": [{"seconds": 60, "steps": [{"kind": "walk", "seconds": 60}]}]}

    def route_matrix(self, origins, destination, mode, departure_at):
        if self.fails:
            raise RuntimeError("provider is down")
        self.asked.append((mode, len(origins), departure_at))
        minutes = departure_at.hour + departure_at.minute + (30 if mode == "PUBLIC_TRANSPORT" else 10)
        return RouteMatrixResult(
            elements=[
                RouteMatrixElement(i, (minutes + i) * 60, "AVAILABLE", None, self.route) for i in range(len(origins))
            ],
            provider="FAKE",
            retrieved_at=datetime.now(UTC),
            resolved_departure_at=departure_at,
        )


@pytest.fixture
def routes(monkeypatch: pytest.MonkeyPatch) -> Routes:
    from app.core.rate_limit import reset_rate_limits
    from app.services import enrichment_service

    fake = Routes()
    monkeypatch.setattr(enrichment_service, "get_journey_routes_adapter", lambda: fake)
    reset_rate_limits()
    return fake


@pytest.fixture
def client() -> TestClient:
    from app.main import app

    return TestClient(app)


def save_profile(client: TestClient, session_id: str, locations: list[dict]) -> None:
    body = {
        "max_budget": 700000,
        "priorities": [{"priority_type": "AFFORDABILITY"}],
        "main_transport_mode": "BOTH",
        "important_locations": locations,
    }
    assert client.put(f"/api/v1/sessions/{session_id}/buyer-profile", json=body).status_code == 200


@pytest.fixture
def session_id(client: TestClient) -> str:
    session = client.post("/api/v1/sessions").json()["session_id"]
    save_profile(client, session, [WORK])
    for number, price in ((214, 838000), (220, 700000)):
        listing = {
            "address": f"{number} Bishan Street 23",
            "asking_price": price,
            "flat_type": "4 ROOM",
            "floor_area_sqm": 90,
            "remaining_lease_years": 65,
        }
        added = client.post(f"/api/v1/sessions/{session}/listings/manual", json=listing)
        assert added.status_code == 201, added.text
    return session


def places(client: TestClient, session_id: str) -> list[dict]:
    return client.get(f"/api/v1/sessions/{session_id}").json()["buyer_profile"]["important_locations"]


def journeys(client: TestClient, session_id: str, trip_id: str) -> list[dict]:
    found = client.get(f"/api/v1/sessions/{session_id}/comparison").json()["journey_results"]
    return [journey for journey in found if journey["important_location_id"] == trip_id]


def test_an_added_trip_is_timed_with_its_route_and_nothing_else_is(client, session_id, routes):
    added = client.post(f"/api/v1/sessions/{session_id}/trips", json=GYM)

    assert added.status_code == 201, added.text
    assert [(mode, homes) for mode, homes, _ in routes.asked] == [("PUBLIC_TRANSPORT", 2)]
    assert [place["label"] for place in places(client, session_id)] == ["Work", "Gym"]
    timed = journeys(client, session_id, added.json()["important_location_id"])
    assert sorted(journey["mode"] for journey in timed) == ["PUBLIC_TRANSPORT"] * 2
    assert all(journey["duration_minutes"] and journey["route"] == routes.route for journey in timed)


def test_switching_to_driving_replaces_the_public_transport_times(client, session_id, routes):
    trip = client.post(f"/api/v1/sessions/{session_id}/trips", json=GYM).json()["important_location_id"]
    url = f"/api/v1/sessions/{session_id}/trips/{trip}"

    assert client.put(url, json=EVENING | {"transport_mode": "DRIVING"}).status_code == 200

    assert {(j["mode"], j["requested_time_local"]) for j in journeys(client, session_id, trip)} == {
        ("DRIVING", "18:15:00")
    }
    assert [place["transport_mode"] for place in places(client, session_id)] == ["PUBLIC_TRANSPORT", "DRIVING"]
    assert client.put(url, json=EVENING | {"transport_mode": "BOTH"}).status_code == 422


def test_a_stored_trip_without_a_route_is_asked_for_again_once(client, session_id, routes):
    from app.db.session import SessionLocal
    from app.repositories.enrichment_repository import EnrichmentRepository

    # Only a flat with a known location has its trips stored. A new spot each run, so nothing is stored yet.
    spot = {"latitude": 1.3 + random.random() / 10, "longitude": 103.85}
    with SessionLocal() as db:
        for listing in client.get(f"/api/v1/sessions/{session_id}").json()["listings"]:
            EnrichmentRepository(db).save_enriched_field(
                UUID(listing["listing_id"]), "geocode", spot, "AVAILABLE", "TEST"
            )
    url = f"/api/v1/sessions/{session_id}/trips"
    kept, routes.route = routes.route, None
    client.post(url, json=GYM)
    routes.route = kept
    for _ in range(2):
        trip = client.post(url, json=GYM).json()["important_location_id"]

    assert len(routes.asked) == 2
    assert all(journey["route"] == kept for journey in journeys(client, session_id, trip))


def test_changing_the_time_keeps_the_trip_and_shows_the_new_time(client, session_id, routes):
    trip = client.post(f"/api/v1/sessions/{session_id}/trips", json=GYM).json()["important_location_id"]
    before = {journey["duration_minutes"] for journey in journeys(client, session_id, trip)}

    changed = client.put(f"/api/v1/sessions/{session_id}/trips/{trip}", json=EVENING)

    assert changed.json() == {"important_location_id": trip}
    after = journeys(client, session_id, trip)
    assert len(after) == 2
    assert {(j["requested_day_type"], j["requested_time_local"]) for j in after} == {("WEEKDAY", "18:15:00")}
    assert {journey["duration_minutes"] for journey in after} != before


def test_a_trip_is_kept_when_the_provider_fails(client, session_id, routes):
    routes.fails = True

    trip = client.post(f"/api/v1/sessions/{session_id}/trips", json=GYM).json()["important_location_id"]

    timed = journeys(client, session_id, trip)
    assert len(timed) == 2
    assert {(j["duration_minutes"], j["status"]) for j in timed} == {(None, "TEMPORARILY_UNAVAILABLE")}


def test_a_trip_can_be_removed_with_its_times(client, session_id, routes):
    trip = client.post(f"/api/v1/sessions/{session_id}/trips", json=GYM).json()["important_location_id"]

    assert client.delete(f"/api/v1/sessions/{session_id}/trips/{trip}").status_code == 204

    assert [place["label"] for place in places(client, session_id)] == ["Work"]
    assert journeys(client, session_id, trip) == []
    assert client.delete(f"/api/v1/sessions/{session_id}/trips/{trip}").status_code == 404


def test_only_five_trips_are_kept_in_the_order_they_were_added(client, session_id, routes):
    for number in range(4):
        body = GYM | {"label": f"Place {number}"}
        assert client.post(f"/api/v1/sessions/{session_id}/trips", json=body).status_code == 201
    asked = len(routes.asked)

    refused = client.post(f"/api/v1/sessions/{session_id}/trips", json=GYM)

    assert refused.status_code == 409
    assert len(routes.asked) == asked
    assert [place["label"] for place in places(client, session_id)] == ["Work", *(f"Place {n}" for n in range(4))]


def test_places_saved_with_the_priorities_keep_their_order(client, session_id):
    labels = ["Work", "Gym", "Mum", "School"]
    save_profile(client, session_id, [WORK | {"label": label} for label in labels])

    assert [place["label"] for place in places(client, session_id)] == labels


def test_another_comparisons_trip_cannot_be_changed_or_removed(client, session_id, routes):
    trip = client.post(f"/api/v1/sessions/{session_id}/trips", json=GYM).json()["important_location_id"]
    other = client.post("/api/v1/sessions").json()["session_id"]
    save_profile(client, other, [])

    assert client.put(f"/api/v1/sessions/{other}/trips/{trip}", json=EVENING).status_code == 404
    assert client.delete(f"/api/v1/sessions/{other}/trips/{trip}").status_code == 404
    assert UUID(trip) in {UUID(place["important_location_id"]) for place in places(client, session_id)}


def test_changes_are_refused_past_the_daily_limit_or_outside_singapore(client, session_id, routes, monkeypatch):
    from app.api import routes as api_routes

    url = f"/api/v1/sessions/{session_id}/trips"
    assert client.post(url, json=GYM | {"latitude": 51.5}).status_code == 422
    assert client.post(f"/api/v1/sessions/{uuid4()}/trips", json=GYM).status_code == 404
    monkeypatch.setattr(api_routes.settings, "trip_changes_daily_cap_per_client", 1)
    assert client.post(url, json=GYM).status_code == 201
    assert client.post(url, json=GYM).status_code == 429
    assert len(routes.asked) == 1
