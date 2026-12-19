"""Shared feeder-journey cache, OneMap task cap and the Public Transport mode of the cloud measurement job."""

import gzip
import json
from datetime import UTC, datetime, timedelta

import pytest

from app.adapters.routing.base import RouteResult, RoutingProviderError
from app.adapters.routing.journey_cache import CachingRoutingProvider, JourneyCache, transit_key
from app.adapters.routing.request_counter import RequestCapExceeded
from app.jobs import cloud_import, cloud_measure
from app.jobs.cloud_store import LocalStore

ORIGIN = (1.3, 103.8)
DEST = (1.31, 103.81)
DEPART = datetime(2026, 12, 21, 8, 0, tzinfo=UTC)


def route(minutes: float = 12.5) -> RouteResult:
    return RouteResult(
        duration_minutes=minutes,
        distance_metres=4000,
        transfers=1,
        walking_minutes=4.0,
        route_steps=[],
        provider="ONEMAP_ROUTING",
        departure_time=DEPART,
        arrival_time=DEPART + timedelta(minutes=minutes),
        traffic_aware=False,
        retrieved_at=DEPART,
    )


class FakeOneMap:
    provider_name = "ONEMAP_ROUTING"

    def __init__(self, fail: bool = False) -> None:
        self.request_count = 0
        self.fail = fail

    def get_transit_route(self, origin, destination, departure_time):
        self.request_count += 1
        if self.fail:
            raise RoutingProviderError("down", "ONEMAP_ROUTING", retryable=True)
        return route()

    def get_walking_route(self, origin, destination):
        self.request_count += 1
        return route(3.0)


def test_cached_journey_is_reused_and_equals_a_fresh_one() -> None:
    inner = FakeOneMap()
    cache = JourneyCache()
    routing = CachingRoutingProvider(inner, cache)

    first = routing.get_transit_route(ORIGIN, DEST, DEPART)
    second = routing.get_transit_route(ORIGIN, DEST, DEPART)

    assert inner.request_count == 1
    assert (cache.hits, cache.misses) == (1, 1)
    assert second == first


def test_a_different_destination_or_departure_date_is_a_different_journey() -> None:
    inner = FakeOneMap()
    routing = CachingRoutingProvider(inner, JourneyCache())

    routing.get_transit_route(ORIGIN, DEST, DEPART)
    routing.get_transit_route(ORIGIN, (1.32, 103.81), DEPART)
    routing.get_transit_route(ORIGIN, DEST, DEPART + timedelta(days=1))
    routing.get_transit_route(ORIGIN, DEST, DEPART + timedelta(hours=1))

    assert inner.request_count == 4
    assert transit_key(ORIGIN, DEST, DEPART, "ONEMAP_ROUTING") != transit_key(ORIGIN, DEST, DEPART, "OTHER")


def test_failures_are_never_cached() -> None:
    inner = FakeOneMap(fail=True)
    cache = JourneyCache()
    routing = CachingRoutingProvider(inner, cache)

    for _ in range(2):
        with pytest.raises(RoutingProviderError):
            routing.get_transit_route(ORIGIN, DEST, DEPART)

    assert inner.request_count == 2
    assert len(cache) == 0


def test_walking_routes_are_not_cached() -> None:
    inner = FakeOneMap()
    routing = CachingRoutingProvider(inner, JourneyCache())
    routing.get_walking_route(ORIGIN, DEST)
    routing.get_walking_route(ORIGIN, DEST)
    assert inner.request_count == 2


def test_cache_round_trips_through_its_stored_form() -> None:
    inner = FakeOneMap()
    cache = JourneyCache()
    first = CachingRoutingProvider(inner, cache).get_transit_route(ORIGIN, DEST, DEPART)

    restored = JourneyCache()
    assert restored.load(cache.dump()) == 1
    again = CachingRoutingProvider(FakeOneMap(), restored).get_transit_route(ORIGIN, DEST, DEPART)

    assert again == first
    assert restored.hits == 1
    assert JourneyCache().load(None) == 0


def test_task_cap_refuses_further_onemap_requests() -> None:
    inner = FakeOneMap()
    capped = cloud_measure.CappedRouting(inner, cap=2)

    capped.get_walking_route(ORIGIN, DEST)
    capped.get_transit_route(ORIGIN, DEST, DEPART)
    with pytest.raises(RequestCapExceeded):
        capped.get_walking_route(ORIGIN, DEST)

    assert capped.capped is True
    assert inner.request_count == 2


def test_cache_hit_does_not_spend_the_cap() -> None:
    inner = FakeOneMap()
    capped = cloud_measure.CappedRouting(inner, cap=1)
    routing = CachingRoutingProvider(capped, JourneyCache())

    routing.get_transit_route(ORIGIN, DEST, DEPART)
    routing.get_transit_route(ORIGIN, DEST, DEPART)

    assert inner.request_count == 1
    assert capped.capped is False


def test_public_transport_is_a_cloud_feature_and_importable() -> None:
    assert "public_transport" in cloud_measure.FEATURES
    assert ("public_transport", "public_transport") in cloud_import.PARTS
    assert set(cloud_measure.versions(cloud_measure.PT_FEATURES)) == {"public_transport"}
    assert "public_transport" not in cloud_measure.versions()


def test_pt_job_writes_under_its_prefix_and_resumes(tmp_path, monkeypatch) -> None:
    store = LocalStore(str(tmp_path))
    registry = [{"block_key": "1|TEST ROAD", "town_code": "TP", "latitude": 1.33, "longitude": 103.85}]
    store.write("input/registry.jsonl.gz", gzip.compress("\n".join(json.dumps(r) for r in registry).encode()))
    fake = FakeOneMap()
    fake.close = lambda: None

    def fake_measure(block, routing, prior):
        routing.get_transit_route(ORIGIN, DEST, DEPART)
        return {
            "block_key": block["block_key"],
            "town_code": block["town_code"],
            "latitude": 1.33,
            "longitude": 103.85,
            "computed_at": datetime.now(UTC).isoformat(),
            "incomplete": False,
            "public_transport": {"components": []},
        }

    monkeypatch.setattr(cloud_measure, "OneMapRoutingProvider", lambda: fake)
    monkeypatch.setattr(cloud_measure, "measure_pt_block", fake_measure)
    monkeypatch.setattr(cloud_measure, "open_store", lambda _target: store)
    monkeypatch.setenv("STORE", str(tmp_path))
    monkeypatch.setenv("MODE", "public_transport")
    monkeypatch.setenv("ONEMAP_TASK_CAP", "200")

    assert cloud_measure.main() == 0
    names = store.list("")
    assert any(n.startswith("pt/results/TP/") for n in names)
    assert "pt/meta/versions.json" in names
    assert "pt/cache/journeys-task0.json.gz" in names
    assert not any(n.startswith("results/") for n in names)

    fake.request_count = 0
    assert cloud_measure.main() == 0  # a second run finds the block done and measures nothing
    assert fake.request_count == 0


def test_task_cap_counts_requests_from_earlier_attempts() -> None:
    inner = FakeOneMap()
    capped = cloud_measure.CappedRouting(inner, cap=5, already_used=4)

    capped.get_walking_route(ORIGIN, DEST)
    assert capped.used == 5
    with pytest.raises(RequestCapExceeded):
        capped.get_walking_route(ORIGIN, DEST)
    assert inner.request_count == 1


def test_pt_job_stops_when_every_block_fails(tmp_path, monkeypatch) -> None:
    store = LocalStore(str(tmp_path))
    registry = [
        {"block_key": f"{i}|TEST ROAD", "town_code": "TP", "latitude": 1.33, "longitude": 103.85} for i in range(30)
    ]
    store.write("input/registry.jsonl.gz", gzip.compress("\n".join(json.dumps(r) for r in registry).encode()))
    fake = FakeOneMap()
    fake.close = lambda: None
    calls = []

    def broken(block, routing, prior):
        calls.append(block["block_key"])
        raise ModuleNotFoundError("numpy")

    monkeypatch.setattr(cloud_measure, "OneMapRoutingProvider", lambda: fake)
    monkeypatch.setattr(cloud_measure, "measure_pt_block", broken)
    monkeypatch.setattr(cloud_measure, "open_store", lambda _target: store)
    monkeypatch.setenv("STORE", str(tmp_path))
    monkeypatch.setenv("MODE", "public_transport")

    with pytest.raises(SystemExit, match="failed"):
        cloud_measure.main()
    assert len(calls) == cloud_measure.MAX_CONSECUTIVE_ERRORS
