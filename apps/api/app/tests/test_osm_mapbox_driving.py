"""OSRM route flexibility, Mapbox peak delay, the hard request cap and the new ranked measurements."""

from __future__ import annotations

import json
from datetime import datetime

import httpx
import pytest

from app.adapters.routing.base import RouteResult, RouteStep, RoutingProviderError, RoutingUnavailableError
from app.adapters.routing.mapbox import MapboxTrafficClient, parse_driving_minutes
from app.adapters.routing.osrm import OsrmRoutingProvider, parse_osrm_routes
from app.adapters.routing.request_counter import MonthlyRequestCounter, RequestCapExceeded
from app.engines.driving.peak_delay_mapbox import REQUESTS_PER_BLOCK, compute_peak_delay_mapbox
from app.engines.driving.route_flexibility_osm import compute_route_flexibility_osm
from app.engines.location_benchmarks.measurements import extract_measurements
from app.engines.time_utils import next_weekday_named_at_hour

ENTRY = ("UPPER SERANGOON ROAD", 1.35, 103.87)


def _encode(points: list[tuple[float, float]]) -> str:
    out, last_lat, last_lng = "", 0, 0
    for lat, lng in points:
        for value, last in ((round(lat * 1e5), last_lat), (round(lng * 1e5), last_lng)):
            delta = value - last
            delta = ~(delta << 1) if delta < 0 else delta << 1
            while delta >= 0x20:
                out += chr((0x20 | (delta & 0x1F)) + 63)
                delta >>= 5
            out += chr(delta + 63)
        last_lat, last_lng = round(lat * 1e5), round(lng * 1e5)
    return out


def _route(minutes: float, line: list[tuple[float, float]], road: str = "Main Road") -> RouteResult:
    return RouteResult(
        duration_minutes=minutes,
        distance_metres=5000,
        transfers=None,
        walking_minutes=None,
        route_steps=[RouteStep(road, "DRIVE", 4000, minutes)],
        provider="OSRM_ROUTING",
        departure_time=None,
        arrival_time=None,
        traffic_aware=False,
        encoded_polyline=_encode(line),
    )


def _line(offset: float) -> list[tuple[float, float]]:
    return [(1.30 + offset, 103.80 + i * 0.01) for i in range(10)]


class FakeOsrm:
    provider_name = "OSRM_ROUTING"

    def __init__(self, routes_by_call: list[list[RouteResult] | Exception]) -> None:
        self.routes_by_call = list(routes_by_call)

    def get_driving_alternatives(self, origin, destination, departure_time=None):
        item = self.routes_by_call.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def test_parse_osrm_routes_orders_fastest_first_and_keeps_geometry():
    payload = {
        "code": "Ok",
        "routes": [
            {
                "duration": 600,
                "distance": 5000,
                "geometry": "abc",
                "legs": [{"steps": [{"name": "PIE", "distance": 900}]}],
            },
            {"duration": 540, "distance": 5200, "geometry": "def", "legs": []},
        ],
    }
    routes = parse_osrm_routes(payload, datetime.now())
    assert [r.duration_minutes for r in routes] == [9.0, 10.0]
    assert routes[1].route_steps[0].instruction == "PIE"
    assert all(not r.traffic_aware for r in routes)


def test_parse_osrm_no_route_is_definitive_and_garbage_is_a_failure():
    with pytest.raises(RoutingUnavailableError):
        parse_osrm_routes({"code": "NoRoute"}, datetime.now())
    with pytest.raises(RoutingProviderError):
        parse_osrm_routes({"code": "InvalidQuery"}, datetime.now())


def test_osrm_provider_requests_alternatives_with_lng_lat_order():
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["path"], seen["query"] = request.url.path, dict(request.url.params)
        return httpx.Response(200, json={"code": "Ok", "routes": [{"duration": 60, "distance": 500, "geometry": "x"}]})

    provider = OsrmRoutingProvider(
        base_url="http://osrm.test", client=httpx.Client(transport=httpx.MockTransport(handler))
    )
    provider.get_driving_alternatives((1.30, 103.80), (1.35, 103.90), None)
    assert seen["path"].endswith("/103.800000,1.300000;103.900000,1.350000")
    assert seen["query"]["alternatives"] == "3" and provider.request_count == 1
    with pytest.raises(RoutingUnavailableError):
        provider.get_driving_route((1.3, 103.8), (1.35, 103.9), datetime.now(), traffic_aware=True)


def test_flexibility_ranks_the_best_independent_practical_alternative():
    fast = _route(10, _line(0))
    independent = _route(11.5, _line(0.05), "Other Road")  # shares nothing with the fast route
    overlapping = _route(10.5, _line(0.0001))  # same road
    too_slow = _route(14, _line(0.08))  # beyond 1.3x
    osrm = FakeOsrm(
        [
            [fast],  # entry: no alternative
            [fast, overlapping, independent, too_slow],
            [fast, independent],
            [fast, too_slow],
        ]
    )
    result = compute_route_flexibility_osm(1.3, 103.8, osrm, ENTRY)
    # entry: no alternative -> 0.3 x 10 = 3.0; CBD 1.5; Jurong East 1.5; Tampines: only too slow -> 3.0
    assert result.value["extra_minutes_best_independent_alternative"] == 2.25
    assert result.value["destinations_with_independent_alternative"] == 2
    cbd = result.evidence[1]
    assert cbd["practical_alternatives"] == 2 and cbd["independent_alternatives"] == 1
    assert (
        extract_measurements("driving_route_flexibility", {"components": [result.to_dict()]})[
            "drive_route_flexibility_extra_minutes"
        ]["value"]
        == 2.25
    )


def test_flexibility_with_no_independent_alternative_is_worst_not_missing():
    fast = _route(10, _line(0))
    osrm = FakeOsrm([[fast], [fast, _route(10.5, _line(0.0001))], [fast], [fast]])
    result = compute_route_flexibility_osm(1.3, 103.8, osrm, ENTRY)
    measured = extract_measurements("driving_route_flexibility", {"components": [result.to_dict()]})
    assert measured["drive_route_flexibility_extra_minutes"]["status"] == "worst"


def test_flexibility_failure_raises_so_nothing_is_stored_but_no_route_is_not_a_failure():
    fast = _route(10, _line(0))
    with pytest.raises(RoutingProviderError):
        compute_route_flexibility_osm(
            1.3, 103.8, FakeOsrm([[fast], RoutingProviderError("down", "OSRM_ROUTING")]), ENTRY
        )
    osrm = FakeOsrm([[fast], RoutingUnavailableError("no route", "OSRM_ROUTING"), [fast], [fast]])
    result = compute_route_flexibility_osm(1.3, 103.8, osrm, ENTRY)
    assert result.value["destinations_unroutable"] == 1


def test_counter_refuses_at_the_cap_and_persists_per_month(tmp_path):
    counter = MonthlyRequestCounter(tmp_path / "c.json", cap=2)
    assert counter.reserve() == 1 and counter.reserve() == 2
    with pytest.raises(RequestCapExceeded):
        counter.reserve()
    assert counter.used() == 2  # the refused request was not counted
    assert MonthlyRequestCounter(tmp_path / "c.json", cap=2).used() == 2  # shared across instances
    assert MonthlyRequestCounter(tmp_path / "c.json", cap=10**9, hard_ceiling=100_000).cap == 100_000
    assert counter.totals() == {counter.month_key(): 2}


def _mapbox(tmp_path, handler, cap=100, run_cap=0):
    return MapboxTrafficClient(
        token="test-token",
        counter=MonthlyRequestCounter(tmp_path / "m.json", cap),
        client=httpx.Client(transport=httpx.MockTransport(handler)),
        run_cap=run_cap,
    )


def test_mapbox_sends_local_depart_at_and_counts_every_request(tmp_path, monkeypatch):
    monkeypatch.setattr("app.adapters.routing.mapbox.MIN_INTERVAL_SECONDS", 0)
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(dict(request.url.params))
        return httpx.Response(200, json={"code": "Ok", "routes": [{"duration": 600}]})

    client = _mapbox(tmp_path, handler)
    when = next_weekday_named_at_hour(1, 8)
    assert client.driving_minutes((1.3, 103.8), (1.35, 103.9), when) == 10.0
    assert seen[0]["depart_at"].endswith("T08:00") and when.weekday() == 1
    assert client.counter.used() == 1


def test_mapbox_cap_stops_before_sending_and_failures_never_leak_the_token(tmp_path, monkeypatch):
    monkeypatch.setattr("app.adapters.routing.mapbox.MIN_INTERVAL_SECONDS", 0)
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        if len(calls) == 1:
            raise httpx.ConnectError("boom https://api.mapbox.com/?access_token=test-token")
        return httpx.Response(200, json={"code": "Ok", "routes": [{"duration": 60}]})

    client = _mapbox(tmp_path, handler, cap=2)
    when = next_weekday_named_at_hour(1, 8)
    with pytest.raises(RoutingProviderError) as failure:
        client.driving_minutes((1.3, 103.8), (1.35, 103.9), when)
    assert "test-token" not in str(failure.value) and failure.value.__cause__ is None
    client.driving_minutes((1.3, 103.8), (1.35, 103.9), when)  # the failed request still counted
    with pytest.raises(RequestCapExceeded):
        client.driving_minutes((1.3, 103.8), (1.35, 103.9), when)
    assert len(calls) == 2


def test_mapbox_requires_a_token(tmp_path):
    with pytest.raises(RoutingProviderError):
        MapboxTrafficClient(token="", counter=MonthlyRequestCounter(tmp_path / "x.json", 5))


def test_parse_driving_minutes():
    assert parse_driving_minutes({"code": "Ok", "routes": [{"duration": 90}]}) == 1.5
    with pytest.raises(RoutingUnavailableError):
        parse_driving_minutes({"code": "NoRoute"})


class FakeTraffic:
    provider_name = "MAPBOX_DRIVING_TRAFFIC"

    def __init__(self, peak: float, off: float) -> None:
        self.peak, self.off, self.calls = peak, off, []

    def driving_minutes(self, origin, destination, depart_at):
        self.calls.append(depart_at)
        return self.peak if depart_at.hour == 8 else self.off


def test_peak_delay_is_peak_minus_off_peak_over_the_same_four_destinations():
    client = FakeTraffic(15.0, 12.0)
    result = compute_peak_delay_mapbox(1.3, 103.8, client, ENTRY)
    assert result.value["peak_delay_minutes"] == 3.0
    assert len(client.calls) == REQUESTS_PER_BLOCK == 4
    assert {c.weekday() for c in client.calls} == {1}
    measured = extract_measurements("driving_peak_delay", {"components": [result.to_dict()]})
    assert measured["drive_peak_delay_minutes"] == {
        "value": 3.0,
        "status": "measured",
        "reason": None,
        "display_value": None,
    }


def test_negative_delay_is_floored_at_zero_for_the_ranked_value_but_kept_as_evidence():
    result = compute_peak_delay_mapbox(1.3, 103.8, FakeTraffic(10.0, 11.0), ENTRY)
    assert result.value["peak_delay_minutes"] == 0.0
    assert result.evidence[0]["delay_minutes"] == -1.0


def test_unrelated_payloads_do_not_produce_the_new_measurements():
    assert (
        extract_measurements("driving_peak_delay", {"components": []})["drive_peak_delay_minutes"]["status"]
        == "unavailable"
    )
    wrong = {
        "components": [
            {"name": "route_flexibility_osm", "status": "calculated", "score": 50, "value": {"provider": "GOOGLE"}}
        ]
    }
    assert (
        extract_measurements("driving_route_flexibility", wrong)["drive_route_flexibility_extra_minutes"]["status"]
        == "unavailable"
    )
    assert json.dumps(extract_measurements("driving_peak_delay", {}))  # serialisable


def test_cloud_peak_retry_uses_the_stored_entry_and_clears_only_the_peak_error():
    from app.jobs.cloud_measure import assign_towns, retry_peak

    entry = {"name": "PIE", "major_road_id": "r1", "node_id": 1, "latitude": 1.35, "longitude": 103.87}
    record = {
        "block_key": "1|X",
        "latitude": 1.3,
        "longitude": 103.8,
        "baseline": {"components": [{"value": {"selected_entry": entry}}]},
        "errors": ["peak_delay: RoutingProviderError"],
        "incomplete": True,
    }
    traffic = FakeTraffic(15.0, 12.0)
    traffic.request_count = 0
    updated = retry_peak(record, traffic)
    assert updated["peak_delay"]["components"][0]["value"]["peak_delay_minutes"] == 3.0
    assert updated["errors"] == [] and updated["incomplete"] is False
    assert retry_peak({**record, "baseline": {"components": [{"value": None}]}}, traffic) is None
    towns = assign_towns([{"town_code": "A"}] * 5 + [{"town_code": "B"}] * 3 + [{"town_code": "C"}] * 3, 2)
    assert sorted(sum(towns, [])) == ["A", "B", "C"]
