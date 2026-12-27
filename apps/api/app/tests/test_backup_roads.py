"""The search for a backup major road, with made-up drives and no network."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.adapters.routing.base import RouteResult, RoutingProviderError, RoutingUnavailableError
from app.engines.location_benchmarks.measurements import extract_measurements
from app.jobs import backup_roads
from app.tests.routing_helpers import _encode_polyline

HOME = (1.35, 103.85)
USUAL = _encode_polyline([HOME, (1.36, 103.85)])
OTHER_WAY = _encode_polyline([HOME, (1.34, 103.85)])


def _point(number: int) -> SimpleNamespace:
    return SimpleNamespace(
        name="ROAD", major_road_id="r", node_id=str(number), candidate_id=f"c{number}", routing_coordinate=(1.3, number)
    )


class _Routing:
    """Answers with the path, or raises the error, planned for each candidate number."""

    def __init__(self, plan: dict[int, object]) -> None:
        self.plan = plan
        self.asked: list[int] = []

    def get_baseline_driving_route(self, _origin, destination) -> RouteResult:
        number = destination[1]
        self.asked.append(number)
        answer = self.plan.get(number, USUAL)
        if isinstance(answer, Exception):
            raise answer
        return RouteResult(5.0, 1000, None, None, [], "ONEMAP_ROUTING", None, None, False, encoded_polyline=answer)


@pytest.fixture
def search(monkeypatch):
    monkeypatch.setattr(backup_roads, "untried_entries", lambda *_: [(_point(n), object()) for n in range(12)])
    valid = SimpleNamespace(
        valid=True,
        reason="ok",
        sustained_overlap_metres=80.0,
        actual_access_latitude=None,
        actual_access_longitude=None,
        route_end_shortfall_metres=0.0,
    )
    monkeypatch.setattr(backup_roads, "validate_sustained_major_road_entry", lambda *_: valid)
    block = {
        "block_key": "1|A ROAD",
        "calculation_version": "v",
        "latitude": HOME[0],
        "longitude": HOME[1],
        "evidence": [],
        "usual_polyline": USUAL,
    }

    def run(plan: dict[int, object], limit: int = 12):
        routing = _Routing(plan)
        return backup_roads.search_block(block, routing, (), None, limit), routing

    return run


def test_stops_after_the_batch_that_holds_a_backup(search) -> None:
    record, routing = search({6: OTHER_WAY})
    assert record["has_backup"] and routing.asked == list(range(10))


def test_gives_up_at_the_limit(search) -> None:
    record, routing = search({}, limit=7)
    assert not record["has_backup"] and len(routing.asked) == 7


def test_no_route_is_final_but_a_failed_request_is_not(search) -> None:
    not_found = RoutingProviderError("x", "ONEMAP_ROUTING", http_status=404)
    record, _ = search({0: RoutingUnavailableError("none", "ONEMAP_ROUTING"), 1: not_found})
    assert len(record["evidence"]) == 10
    with pytest.raises(RoutingProviderError):
        search({0: RoutingProviderError("down", "ONEMAP_ROUTING", retryable=True)})


def test_added_drives_give_the_block_a_backup_and_keep_its_usual_road(search) -> None:
    record, _ = search({0: OTHER_WAY})
    usual = {
        "selected": True,
        "sla_major_road_name": "PIE",
        "candidate_id": "usual",
        "baseline_driving_duration_minutes": 2.0,
        "encoded_polyline": USUAL,
    }
    component = {
        "name": "major_road_access",
        "status": "calculated",
        "score": 50.0,
        "value": {
            "measurement": "baseline_estimated_driving_time",
            "provider": "ONEMAP_ROUTING",
            "traffic_aware": False,
            "baseline_duration_minutes": 2.0,
        },
        "evidence": [usual],
    }
    payload = {"components": [component]}
    before = extract_measurements("driving_baseline", payload)
    assert before[backup_roads.MEASURE]["status"] == "worst"
    assert backup_roads.add_drives(payload, record) == 5
    assert backup_roads.add_drives(payload, record) == 0
    after = extract_measurements("driving_baseline", payload)
    assert (after[backup_roads.MEASURE]["status"], after[backup_roads.MEASURE]["value"]) == ("measured", 3.0)
    key = "drive_major_road_baseline_minutes"
    assert after[key] == before[key]


def test_a_rerun_skips_saved_blocks_and_tries_failed_ones_again(tmp_path, monkeypatch) -> None:
    store = backup_roads.open_store(str(tmp_path))
    version = backup_roads.calculation_version(backup_roads.FEATURE_SET)
    blocks = [{"block_key": key, "calculation_version": version} for key in ("a", "b")]
    store.write(backup_roads.BLOCKS_FILE, backup_roads._pack(blocks))
    asked: list[str] = []
    down = {"b"}

    def fake_search(block, *_):
        asked.append(block["block_key"])
        if block["block_key"] in down:
            raise RoutingProviderError("down", "ONEMAP_ROUTING", retryable=True)
        return {**block, "has_backup": True, "evidence": []}

    monkeypatch.setattr(backup_roads, "search_block", fake_search)
    monkeypatch.setattr(backup_roads, "OneMapRoutingProvider", lambda: SimpleNamespace(request_count=0))
    assert backup_roads.main(["measure", "--store", str(tmp_path)]) == 1
    down.clear()
    assert backup_roads.main(["measure", "--store", str(tmp_path)]) == 0
    assert sorted(asked) == ["a", "b", "b"]
    assert set(backup_roads.saved_results(store)) == {"a", "b"}


def test_a_missing_path_comes_from_the_first_router_with_the_same_drive() -> None:
    usual = {"baseline_driving_distance_metres": 256, "catalogue_target_latitude": 1.3, "catalogue_target_longitude": 1}

    def router(metres: int, provider: str):
        route = RouteResult(5.0, metres, None, None, [], provider, None, None, False, encoded_polyline=USUAL)
        return SimpleNamespace(get_baseline_driving_route=lambda *_: route)

    def broken(*_):
        raise RoutingProviderError("down", "ONEMAP_ROUTING")

    onemap, google = router(260, "ONEMAP_ROUTING"), router(270, "GOOGLE_ROUTES")
    assert backup_roads.find_path(HOME, usual, [onemap, google]) == (USUAL, "ONEMAP_ROUTING")
    for unusable in (router(900, "ONEMAP_ROUTING"), SimpleNamespace(get_baseline_driving_route=broken)):
        assert backup_roads.find_path(HOME, usual, [unusable, google]) == (USUAL, "GOOGLE_ROUTES")
    assert backup_roads.find_path(HOME, usual, [router(900, "ONEMAP_ROUTING")]) is None
