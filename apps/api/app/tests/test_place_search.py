"""Saved-place search: stored answers first, then Google within its limits."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.adapters.base import PlaceDetails, PlaceSuggestion
from app.api import routes
from app.core.config import settings
from app.db.session import SessionLocal
from app.main import app
from app.models.orm import PlaceDetailsORM, PlaceSearchORM


class StubGoogle:
    provider = "GOOGLE_PLACES"

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.results = [PlaceSuggestion("ChIJ-test-mbc", "Mapletree Business City, SG", "Mapletree Business City")]

    def autocomplete(self, query: str) -> list[PlaceSuggestion]:
        self.calls.append(query)
        return self.results

    def get_details(self, place_id: str) -> PlaceDetails:
        self.calls.append(place_id)
        return PlaceDetails("ChIJ-newer-id", "10 Pasir Panjang Rd, Singapore 117438", 1.2745, 103.799, self.provider)


@pytest.fixture
def google(monkeypatch):
    def clear() -> None:
        with SessionLocal() as db:
            db.execute(delete(PlaceSearchORM))
            db.execute(delete(PlaceDetailsORM))
            db.commit()

    stub = StubGoogle()
    monkeypatch.setattr(settings, "places_endpoints_enabled", True)
    monkeypatch.setattr(routes, "get_places_adapter", lambda: stub)
    clear()
    yield stub
    clear()


def _search(q: str):
    return TestClient(app).get("/api/v1/places/autocomplete", params={"q": q})


def test_a_search_is_sent_to_google_once(google) -> None:
    first = _search("Mapletree  Business")
    assert first.status_code == 200
    assert first.json()["suggestions"][0]["place_id"] == "ChIJ-test-mbc"
    assert _search(" mapletree business ").json() == first.json()
    assert google.calls == ["mapletree business"]


def test_a_place_is_requested_once_and_keeps_the_id_asked_for(google) -> None:
    client = TestClient(app)
    first = client.get("/api/v1/places/ChIJ-test-mbc").json()
    assert first["place_id"] == "ChIJ-test-mbc"
    assert first["latitude"] == 1.2745
    assert client.get("/api/v1/places/ChIJ-test-mbc").json() == first
    assert google.calls == ["ChIJ-test-mbc"]


def test_an_empty_answer_is_asked_again(google) -> None:
    google.results = []
    assert _search("nowhere at all").json() == {"suggestions": []}
    _search("nowhere at all")
    assert len(google.calls) == 2


def test_the_daily_limit_stops_new_requests_but_not_stored_answers(google, monkeypatch) -> None:
    monkeypatch.setattr(settings, "places_daily_cap_per_client", 1)
    assert _search("mapletree").status_code == 200
    assert _search("raffles place").status_code == 502
    assert _search("mapletree").status_code == 200
    assert google.calls == ["mapletree"]


def test_short_searches_and_malformed_ids_never_reach_google(google) -> None:
    assert _search("ab").status_code == 422
    assert TestClient(app).get("/api/v1/places/ChIJ%3Ffields=*").status_code == 422
    assert google.calls == []
