"""Free-tier guards: usage counters, reuse of journeys and Smart Paste, endpoint caps."""

from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, time
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.adapters.base import AdapterError, RouteMatrixElement, RouteMatrixResult
from app.adapters.routing.base import RoutingProviderError
from app.core.config import settings
from app.domain.enums import ComponentStatus
from app.domain.transport_models import ComponentResult
from app.engines.driving.stored_evidence import stored_peak_access_penalty, stored_route_connectivity
from app.services import provider_usage

needs_db = pytest.mark.skipif(
    "test" not in os.getenv("DATABASE_URL", ""),
    reason="Requires a disposable PostgreSQL test database (DATABASE_URL containing 'test')",
)


# --- usage counter -----------------------------------------------------------


def test_reserve_refuses_past_the_cap_without_counting(monkeypatch):
    monkeypatch.setattr(settings, "llm_daily_request_cap", 2)
    assert provider_usage.reserve(provider_usage.LLM) == 1
    assert provider_usage.reserve(provider_usage.LLM) == 2
    with pytest.raises(provider_usage.UsageCapReached):
        provider_usage.reserve(provider_usage.LLM)
    period = provider_usage.period_key("day")
    assert provider_usage.get_usage_store().used("llm", period) == 2


def test_multi_unit_reservation_cannot_overshoot(monkeypatch):
    monkeypatch.setattr(settings, "google_route_matrix_monthly_element_cap", 10)
    provider_usage.reserve(provider_usage.GOOGLE_ROUTE_MATRIX, 8)
    with pytest.raises(provider_usage.UsageCapReached):
        provider_usage.reserve(provider_usage.GOOGLE_ROUTE_MATRIX, 3)
    assert provider_usage.reserve(provider_usage.GOOGLE_ROUTE_MATRIX, 2) == 10


def test_negative_cap_counts_without_limiting(monkeypatch):
    monkeypatch.setattr(settings, "llm_daily_request_cap", -1)
    for _ in range(50):
        provider_usage.reserve(provider_usage.LLM)
    assert provider_usage.get_usage_store().used("llm", provider_usage.period_key("day")) == 50


def test_unlimited_budget_is_not_blocked_by_a_counter_outage(monkeypatch):
    class BrokenStore:
        def try_add(self, *args):
            raise RuntimeError("database down")

    monkeypatch.setattr(settings, "llm_daily_request_cap", -1)
    provider_usage.set_usage_store(BrokenStore())
    assert provider_usage.reserve(provider_usage.LLM) == 0


def test_zero_cap_refuses_every_call(monkeypatch):
    monkeypatch.setattr(settings, "google_places_monthly_request_cap", 0)
    with pytest.raises(provider_usage.UsageCapReached):
        provider_usage.reserve(provider_usage.GOOGLE_PLACES)


def test_counter_failure_refuses_the_request():
    class BrokenStore:
        def try_add(self, *args):
            raise RuntimeError("database down")

        def used(self, *args):
            raise RuntimeError("database down")

    provider_usage.set_usage_store(BrokenStore())
    with pytest.raises(provider_usage.UsageCapReached) as caught:
        provider_usage.reserve(provider_usage.GOOGLE_ROUTES)
    assert caught.value.counter_unavailable


def test_periods_use_singapore_calendar():
    late_utc = datetime(2026, 12, 31, 17, 0, tzinfo=UTC)  # 1 Jan 01:00 in Singapore
    assert provider_usage.period_key("month", late_utc) == "2027-01"
    assert provider_usage.period_key("day", late_utc) == "2027-01-01"


@needs_db
def test_database_counter_is_atomic_under_concurrency():
    from sqlalchemy import text

    from app.db.session import SessionLocal

    store = provider_usage.DatabaseUsageStore()
    provider = f"test_{uuid4().hex[:8]}"
    try:
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: store.try_add(provider, "2026-12", 1, 25), range(40)))
        assert sum(1 for r in results if r is not None) == 25
        assert store.used(provider, "2026-12") == 25
    finally:
        with SessionLocal() as db:
            db.execute(text("DELETE FROM provider_usage WHERE provider = :p"), {"p": provider})
            db.commit()


# --- providers refuse before sending -------------------------------------------


def test_google_routing_refuses_at_cap_without_http(monkeypatch):
    from app.adapters.routing.google import GoogleRoutingProvider

    monkeypatch.setattr(settings, "google_maps_api_key", "test-key")
    monkeypatch.setattr(settings, "google_routes_monthly_request_cap", 0)

    def no_http(**kwargs):
        raise AssertionError("no request may be sent past the cap")

    monkeypatch.setattr("app.adapters.routing.google.httpx.Client", no_http)
    provider = GoogleRoutingProvider()
    with pytest.raises(RoutingProviderError) as caught:
        provider._compute_routes((1.35, 103.82), (1.30, 103.85), "DRIVE", None, alternatives=False, traffic_aware=False)
    assert caught.value.error_code == "usage_cap_reached"
    assert caught.value.retryable is False


def test_route_matrix_counts_every_element(monkeypatch):
    from app.adapters.live.google_routes import LiveGoogleRoutesAdapter

    monkeypatch.setattr(settings, "google_maps_api_key", "test-key")
    monkeypatch.setattr(settings, "google_route_matrix_monthly_element_cap", 3)

    def no_http(**kwargs):
        raise AssertionError("no request may be sent past the cap")

    monkeypatch.setattr("app.adapters.live.google_routes.httpx.Client", no_http)
    with pytest.raises(RoutingProviderError) as caught:
        LiveGoogleRoutesAdapter().route_matrix(
            [(1.35, 103.82)] * 4, (1.30, 103.85), "DRIVING", datetime(2026, 12, 21, 0, tzinfo=UTC)
        )
    assert caught.value.error_code == "usage_cap_reached"


def test_gemini_refuses_at_daily_cap(monkeypatch):
    from app.adapters.live import gemini

    monkeypatch.setattr(settings, "llm_provider", "gemini")
    monkeypatch.setattr(settings, "llm_api_key", "test-key")
    monkeypatch.setattr(settings, "llm_daily_request_cap", 0)
    adapter = gemini.LiveGeminiAdapter()

    class NoCalls:
        def generate_content(self, **kwargs):
            raise AssertionError("no request may be sent past the cap")

    adapter.client = type("Client", (), {"models": NoCalls()})()
    with pytest.raises(AdapterError) as caught:
        adapter.extract("Blk 217 Bishan Street 23, 4-room flat, asking $650,000")
    assert caught.value.error_code == "usage_cap_reached"
    assert "free daily limit" in str(caught.value)


def test_places_adapter_refuses_at_cap(monkeypatch):
    from app.adapters.live.google_places import LiveGooglePlacesAdapter

    monkeypatch.setattr(settings, "google_places_monthly_request_cap", 0)
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: (_ for _ in ()).throw(AssertionError("sent")))
    with pytest.raises(AdapterError) as caught:
        LiveGooglePlacesAdapter().autocomplete("Bishan")
    assert caught.value.error_code == "usage_cap_reached"


# --- endpoints -------------------------------------------------------------------


def _client() -> TestClient:
    from app.main import app

    return TestClient(app)


def test_places_endpoints_are_off_by_default():
    client = _client()
    assert client.get("/api/v1/places/autocomplete", params={"q": "Bishan"}).status_code == 404
    assert client.get("/api/v1/places/ChIJabc").status_code == 404


def test_provider_usage_endpoint_lists_caps_without_secrets(monkeypatch):
    monkeypatch.setattr(settings, "google_maps_api_key", "secret-value")
    provider_usage.reserve(provider_usage.LLM)
    response = _client().get("/api/v1/provider-usage")
    assert response.status_code == 200
    rows = {row["provider"]: row for row in response.json()["providers"]}
    assert set(rows) == {"google_routes", "google_route_matrix", "google_places", "llm", "mapbox_journeys"}
    assert rows["llm"]["used"] == 1
    assert rows["llm"]["cap"] is None  # counted, not limited, by default
    assert rows["llm"]["remaining"] is None
    assert "secret-value" not in response.text


def test_daily_cap_per_session_on_smart_paste(monkeypatch):
    from app.core.rate_limit import RateLimitMiddleware

    monkeypatch.setattr(settings, "smart_paste_daily_cap_per_session", 2)
    session = str(uuid4())
    path = f"/api/v1/sessions/{session}/smart-paste"
    keys = [RateLimitMiddleware._daily_key(path) for _ in range(2)]
    assert keys[0] is not None and keys[0][1] == 2 and keys[0][2][1] == session
    assert RateLimitMiddleware._daily_key(f"/api/v1/sessions/{session}/enrichment/start")[0] == "enrichment"
    assert RateLimitMiddleware._daily_key(f"/api/v1/sessions/{session}/buyer-profile") is None


def test_daily_cap_blocks_after_limit(monkeypatch):
    monkeypatch.setattr(settings, "enrichment_daily_cap_per_session", 1)
    client = _client()
    session = str(uuid4())
    first = client.post(f"/api/v1/sessions/{session}/enrichment/start")
    second = client.post(f"/api/v1/sessions/{session}/enrichment/start")
    assert first.status_code != 429
    assert second.status_code == 429
    other = client.post(f"/api/v1/sessions/{uuid4()}/enrichment/start")
    assert other.status_code != 429


# --- stored block driving evidence -------------------------------------------


def _component(name: str, value: dict, evidence: list[dict]) -> ComponentResult:
    return ComponentResult(
        name=name,
        value=value,
        score=80.0,
        weight=0.0,
        status=ComponentStatus.CALCULATED,
        explanation="stored",
        evidence=evidence,
        source="stored source",
    )


def test_stored_flexibility_becomes_route_connectivity_with_listing_weight():
    stored = _component("route_flexibility_osm", {"independent_alternatives": 2, "distinct_roads_used": 5}, [])
    result = stored_route_connectivity(stored)
    assert result.name == "route_connectivity"
    assert result.weight == 0.25
    assert result.score == 80.0
    assert result.value["independent_alternatives"] == 2
    assert result.value["distinct_major_roads_reached"] == 5


def test_stored_peak_delay_becomes_peak_access_penalty():
    stored = _component(
        "peak_delay_mapbox",
        {"peak_delay_minutes": 2.5},
        [{"destination": "Selected entry: PIE", "peak_minutes": 9.0, "off_peak_minutes": 6.5, "delay_minutes": 2.5}],
    )
    result = stored_peak_access_penalty(stored)
    assert result.name == "peak_access_penalty"
    assert result.weight == 0.25
    assert result.value["penalty_minutes"] == 2.5
    assert result.evidence[0]["selected"] is True
    assert result.evidence[0]["peak_duration_minutes"] == 9.0
    assert "selected" not in stored.evidence[0]


def test_missing_stored_evidence_is_not_assessed():
    result = stored_peak_access_penalty(None)
    assert result.name == "peak_access_penalty"
    assert result.status == ComponentStatus.NOT_ASSESSED
    assert result.score is None
    assert stored_route_connectivity(None).status == ComponentStatus.NOT_ASSESSED


def test_google_driving_evidence_is_off_by_default():
    from app.core.config import Settings

    assert Settings(_env_file=None).google_driving_evidence_enabled is False


# --- journey cache ---------------------------------------------------------------


class CountingRoutes:
    provider = "GOOGLE_ROUTES"

    def __init__(self):
        self.calls: list[int] = []

    def route_matrix(self, origins, destination, mode, departure_at):
        self.calls.append(len(origins))
        return RouteMatrixResult(
            elements=[
                RouteMatrixElement(origin_index=i, duration_seconds=1200 + i, status="AVAILABLE")
                for i in range(len(origins))
            ],
            provider=self.provider,
            retrieved_at=datetime.now(UTC),
            resolved_departure_at=departure_at,
        )


@needs_db
def test_journey_times_are_reused_and_only_new_homes_are_requested():
    from sqlalchemy import delete

    from app.db.session import SessionLocal
    from app.models.orm import JourneyRouteCacheORM
    from app.services.enrichment_service import EnrichmentService

    db = SessionLocal()
    try:
        db.execute(delete(JourneyRouteCacheORM))
        db.commit()
        service = EnrichmentService(db)
        routes = CountingRoutes()
        departure = datetime(2026, 12, 21, 0, tzinfo=UTC)
        dest = (1.2840, 103.8510)
        args = (dest, "DRIVING", "WEEKDAY", time(8, 0), departure)

        first = service._journey_durations(routes, [(1.3500, 103.8500), (1.3600, 103.8400)], [True, True], *args)
        db.commit()
        assert routes.calls == [2]
        assert [o["duration_seconds"] for o in first] == [1200, 1201]

        # Same two homes again plus a new one, and a placeholder location.
        second = service._journey_durations(
            routes,
            [(1.3500, 103.8500), (1.3700, 103.8300), (1.3600, 103.8400), (1.3521, 103.8498)],
            [True, True, True, False],
            *args,
        )
        db.commit()
        assert routes.calls == [2, 2]  # only the new home and the placeholder were requested
        assert [o["duration_seconds"] for o in second] == [1200, 1200, 1201, 1201]

        # The placeholder is never stored.
        stored = {row.origin_key for row in db.query(JourneyRouteCacheORM).all()}
        assert "1.3521,103.8498" not in stored
        assert len(stored) == 3
    finally:
        db.execute(delete(JourneyRouteCacheORM))
        db.commit()
        db.close()


@needs_db
def test_failed_journey_request_is_not_stored():
    from sqlalchemy import delete

    from app.db.session import SessionLocal
    from app.models.orm import JourneyRouteCacheORM
    from app.services.enrichment_service import EnrichmentService

    class Failing:
        provider = "GOOGLE_ROUTES"

        def route_matrix(self, *args):
            raise RoutingProviderError("cap reached", "GOOGLE_ROUTES", error_code="usage_cap_reached")

    db = SessionLocal()
    try:
        db.execute(delete(JourneyRouteCacheORM))
        db.commit()
        outcomes = EnrichmentService(db)._journey_durations(
            Failing(),
            [(1.35, 103.85)],
            [True],
            (1.28, 103.85),
            "PUBLIC_TRANSPORT",
            "WEEKDAY",
            time(8, 0),
            datetime(2026, 12, 21, 0, tzinfo=UTC),
        )
        assert outcomes[0]["failed"] is True
        assert db.query(JourneyRouteCacheORM).count() == 0
    finally:
        db.close()


# --- Smart Paste reuse -------------------------------------------------------------


@needs_db
def test_identical_paste_reuses_the_extraction(monkeypatch):
    from app.adapters.base import LLMExtractionResult
    from app.db.session import SessionLocal
    from app.repositories.session_repository import SessionRepository
    from app.services.smart_paste import service as smart_paste_service

    calls: list[str] = []

    class FakeLLM:
        def extract(self, cleaned_text):
            calls.append(cleaned_text)
            return LLMExtractionResult(
                candidates={
                    "address": [
                        {
                            "value": "217 Bishan Street 23",
                            "raw_text": "217 Bishan Street 23",
                            "source_snippet": "217 Bishan Street 23",
                            "source_section": "listing",
                            "model_confidence": 0.9,
                            "status": "AVAILABLE",
                        }
                    ]
                },
                extraction_warnings=[],
                agent_claims=[],
                property_category="HDB",
                model_name="fake-model",
            )

    monkeypatch.setattr(smart_paste_service, "get_llm_adapter", lambda: FakeLLM())
    text = f"Blk 217 Bishan Street 23, 4-room HDB flat for sale, asking $650,000. Ref {uuid4()}"
    db = SessionLocal()
    try:
        repo = SessionRepository(db)
        first_session = repo.create_session().id
        second_session = repo.create_session().id
        service = smart_paste_service.SmartPasteService(db)
        first, _ = service.extract(first_session, text)
        second, _ = service.extract(second_session, text)
        assert len(calls) == 1
        assert second.listing_input_id != first.listing_input_id
        assert second.session_id == second_session
        assert second.candidates.keys() == first.candidates.keys()

        service.extract(second_session, text + " Updated price $640,000.")
        assert len(calls) == 2

        monkeypatch.setattr(settings, "smart_paste_reuse_days", 0)
        service.extract(second_session, text)
        assert len(calls) == 3
    finally:
        db.close()


# --- free saved-place journeys --------------------------------------------------


class FakeTransit:
    def __init__(self):
        self.calls = 0

    def get_transit_ways(self, origin, destination, departure):
        from app.adapters.routing.base import RoutingUnavailableError

        self.calls += 1
        if origin[0] > 1.4:
            raise RoutingUnavailableError("no itinerary", "ONEMAP_ROUTING")
        return [{"seconds": 1890, "steps": []}]


def test_free_journeys_route_transit_through_onemap_per_home():
    from app.adapters.live.free_journeys import FreeJourneyRoutesAdapter

    transit = FakeTransit()
    result = FreeJourneyRoutesAdapter(transit=transit).route_matrix(
        [(1.35, 103.85), (1.45, 103.80)], (1.28, 103.85), "PUBLIC_TRANSPORT", datetime(2030, 1, 7, 0, tzinfo=UTC)
    )
    assert transit.calls == 2
    assert result.provider == "ONEMAP_ROUTING"
    assert [e.duration_seconds for e in result.elements] == [1890, None]
    assert result.elements[1].provider_status == "NO_ROUTE"


def test_free_journeys_drive_through_mapbox_on_the_shared_counter(monkeypatch):
    from app.adapters.live.free_journeys import FreeJourneyRoutesAdapter, SharedMapboxCounter
    from app.adapters.routing.mapbox import MapboxTrafficClient

    monkeypatch.setattr(settings, "mapbox_journeys_monthly_request_cap", 1)
    monkeypatch.setattr(settings, "mapbox_min_request_interval_seconds", 0.0)
    monkeypatch.setattr("app.adapters.routing.mapbox.MIN_INTERVAL_SECONDS", 0.0)
    sent: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(str(request.url))
        return httpx.Response(
            200, json={"code": "Ok", "routes": [{"duration": 900.0, "distance": 9200.4, "geometry": "abc"}]}
        )

    client = MapboxTrafficClient(
        token="test-token", counter=SharedMapboxCounter(), client=httpx.Client(transport=httpx.MockTransport(handler))
    )
    result = FreeJourneyRoutesAdapter(driving=client).route_matrix(
        [(1.35, 103.85), (1.36, 103.84)], (1.28, 103.85), "DRIVING", datetime(2020, 1, 6, 0, tzinfo=UTC)
    )
    assert len(sent) == 1  # the second home is refused by the cap before sending
    assert result.provider == "MAPBOX_DRIVING_TRAFFIC"
    assert result.elements[0].duration_seconds == 900
    drive = {"kind": "drive", "seconds": 900, "metres": 9200.4, "path": "abc"}
    assert result.elements[0].route == {"ways": [{"seconds": 900, "steps": [drive]}]}
    assert "overview=simplified" in sent[0]
    assert result.elements[1].duration_seconds is None
    assert "cap" in (result.elements[1].provider_status or "")
    assert result.resolved_departure_at > datetime.now(UTC)  # a past departure is moved to a future week


def test_journeys_use_free_providers_by_default(monkeypatch):
    from app.adapters.factory import get_journey_routes_adapter
    from app.adapters.live.free_journeys import FreeJourneyRoutesAdapter
    from app.adapters.live.google_routes import LiveGoogleRoutesAdapter

    monkeypatch.setattr(settings, "demo_mode", False)
    monkeypatch.setattr(settings, "google_maps_api_key", "test-key")
    assert isinstance(get_journey_routes_adapter(), FreeJourneyRoutesAdapter)
    monkeypatch.setattr(settings, "journey_routing_provider", "google")
    assert isinstance(get_journey_routes_adapter(), LiveGoogleRoutesAdapter)
