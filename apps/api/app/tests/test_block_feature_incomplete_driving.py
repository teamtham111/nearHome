"""Driving-baseline incomplete results follow the same rule as public transport.

A major-road result that is incomplete because routing requests failed
transiently is kept as incomplete evidence, selected again by later ``measure``
runs up to the attempt cap, and never reused on the live path. A definitive
result is final.
"""

from __future__ import annotations

import argparse
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import pytest

from app.engines.location_benchmarks.measurements import extract_measurements
from app.jobs import location_benchmarks as job
from app.services.block_features import (
    BlockFeatureService,
    calculation_version,
    compress_payload,
    incomplete_routing_state,
    source_fingerprint,
)
from app.tests.test_block_feature_incomplete import FakeRepo

FEATURE = "driving_baseline"


def _payload(status: str, value: dict | None, *, score: float | None = None) -> dict:
    return {
        "components": [
            {"name": "major_road_access", "status": status, "score": score, "value": value},
            {"name": "parking_convenience", "status": "calculated", "score": 60.0, "value": {}},
        ]
    }


VALIDATED = _payload(
    "calculated",
    {
        "measurement": "baseline_estimated_driving_time",
        "provider": "ONEMAP_ROUTING",
        "traffic_aware": False,
        "baseline_duration_minutes": 6.0,
        "rejection_summary": {"routing_failed_requests": 2, "retryable_failed_requests": 2},
    },
    score=85.0,
)
ALL_FAILED_TRANSIENT = _payload("provider_error", {"routing_failed_requests": 30, "retryable_failed_requests": 30})
NO_VALID_WITH_TRANSIENT = _payload(
    "not_assessed",
    {"rejection_summary": {}, "routing_failed_requests": 2, "retryable_failed_requests": 2},
)
ROUTES_NONE_VALIDATED = _payload(
    "not_assessed", {"rejection_summary": {}, "routing_failed_requests": 0, "retryable_failed_requests": 0}
)
DEFINITIVE_NO_ROUTE = _payload(
    "not_assessed", {"routing_failed_requests": 30, "retryable_failed_requests": 0}
)
NO_NEARBY_ROAD = _payload("not_assessed", None)

RETRYABLE = [ALL_FAILED_TRANSIENT, NO_VALID_WITH_TRANSIENT]
FINAL = [VALIDATED, ROUTES_NONE_VALIDATED, DEFINITIVE_NO_ROUTE, NO_NEARBY_ROAD]


def _measure(service: BlockFeatureService, payload: dict, key: str = "A", **kwargs: Any):
    return service.get_or_compute(key, FEATURE, (1.3, 103.8), "t", lambda *_: payload, reuse=False, **kwargs)


def _store(repo: FakeRepo, key: str, payload: dict, *, status: str) -> None:
    repo.rows[(key, FEATURE, calculation_version(FEATURE))] = SimpleNamespace(
        block_key=key,
        status=status,
        source_fingerprint=source_fingerprint(FEATURE),
        computed_at=datetime.now(UTC),
        origin_latitude=1.3,
        origin_longitude=103.8,
        payload_gz=compress_payload(payload),
    )


@pytest.mark.parametrize("payload", RETRYABLE)
def test_transient_routing_failure_is_retryable_incomplete(payload: dict) -> None:
    state = incomplete_routing_state(FEATURE, payload)
    assert state is not None and state["retryable"] is True and state["retryable_failed_requests"] > 0


@pytest.mark.parametrize("payload", FINAL)
def test_definitive_results_are_complete(payload: dict) -> None:
    assert incomplete_routing_state(FEATURE, payload) is None


@pytest.mark.parametrize("payload", RETRYABLE)
def test_backfill_stores_incomplete_driving_result_with_attempt_count(payload: dict) -> None:
    repo = FakeRepo()
    service = BlockFeatureService(repo)  # type: ignore[arg-type]
    outcome = _measure(service, payload, store_incomplete=True)
    assert repo.get_feature("A", FEATURE, calculation_version(FEATURE)).status == "incomplete"
    assert outcome.incomplete["attempts"] == 1
    _measure(service, payload, store_incomplete=True)
    assert service.cached("A", FEATURE, include_incomplete=True).incomplete["attempts"] == 2


def test_an_incomplete_driving_result_is_never_ranked() -> None:
    measured = extract_measurements(FEATURE, ALL_FAILED_TRANSIENT)["drive_major_road_baseline_minutes"]
    assert measured["status"] == "unavailable"


@pytest.mark.parametrize("payload", RETRYABLE)
def test_job_reselects_until_the_attempt_cap(payload: dict) -> None:
    repo = FakeRepo()
    service = BlockFeatureService(repo)  # type: ignore[arg-type]
    for _ in range(3):
        _measure(service, payload, store_incomplete=True)
    assert service.needs_measurement("A", FEATURE, max_attempts=3) is False
    assert service.needs_measurement("A", FEATURE, max_attempts=4) is True


@pytest.mark.parametrize("payload", RETRYABLE)
def test_job_reselects_a_block_after_the_first_failed_attempt(payload: dict) -> None:
    repo = FakeRepo()
    service = BlockFeatureService(repo)  # type: ignore[arg-type]
    _measure(service, payload, store_incomplete=True)
    assert service.needs_measurement("A", FEATURE) is True


@pytest.mark.parametrize("payload", FINAL)
def test_job_does_not_reselect_definitive_results(payload: dict) -> None:
    repo = FakeRepo()
    service = BlockFeatureService(repo)  # type: ignore[arg-type]
    _measure(service, payload, store_incomplete=True)
    assert service.needs_measurement("A", FEATURE) is False


def test_a_definitive_retry_replaces_the_incomplete_row() -> None:
    repo = FakeRepo()
    service = BlockFeatureService(repo)  # type: ignore[arg-type]
    _measure(service, ALL_FAILED_TRANSIENT, store_incomplete=True)
    _measure(service, VALIDATED, store_incomplete=True)
    assert service.cached("A", FEATURE) is not None
    assert service.needs_measurement("A", FEATURE) is False


@pytest.mark.parametrize("payload", RETRYABLE)
def test_live_path_ignores_a_stored_incomplete_row_and_computes_live(payload: dict) -> None:
    repo = FakeRepo()
    _store(repo, "A", {**payload, "marker": "stored"}, status="incomplete")
    service = BlockFeatureService(repo)  # type: ignore[arg-type]
    assert service.cached("A", FEATURE) is None
    outcome = service.get_or_compute("A", FEATURE, (1.3, 103.8), "t", lambda *_: {**VALIDATED, "marker": "live"})
    assert outcome.reused is False and outcome.payload["marker"] == "live"


@pytest.mark.parametrize("payload", RETRYABLE)
def test_live_path_never_stores_an_incomplete_driving_result(payload: dict) -> None:
    repo = FakeRepo()
    outcome = BlockFeatureService(repo).get_or_compute(  # type: ignore[arg-type]
        "A", FEATURE, (1.3, 103.8), "t", lambda *_: payload
    )
    assert outcome.reused is False and repo.rows == {}


def test_live_path_still_reuses_a_definitive_result() -> None:
    repo = FakeRepo()
    _store(repo, "A", {**VALIDATED, "marker": "stored"}, status="available")
    outcome = BlockFeatureService(repo).get_or_compute(  # type: ignore[arg-type]
        "A", FEATURE, (1.3, 103.8), "t", lambda *_: {"marker": "live"}
    )
    assert outcome.reused is True and outcome.payload["marker"] == "stored"


def test_measure_command_retries_only_the_incomplete_driving_block(monkeypatch: pytest.MonkeyPatch) -> None:
    repo = FakeRepo()
    _store(repo, "A", VALIDATED, status="available")
    _store(
        repo,
        "B",
        {
            **ALL_FAILED_TRANSIENT,
            "benchmark_incomplete": {**incomplete_routing_state(FEATURE, ALL_FAILED_TRANSIENT), "attempts": 1},
        },
        status="incomplete",
    )
    computed: list[str] = []

    class Session:
        def __enter__(self) -> Session:
            return self

        def __exit__(self, *_: object) -> None:
            return None

        def commit(self) -> None: ...
        def rollback(self) -> None: ...

    def fake_compute(feature_set: str, block: Any, *_: Any):
        def run(*_coords: float) -> dict:
            computed.append(block.block_key)
            return VALIDATED

        return run

    class FakeAvailability:
        pass

    monkeypatch.setattr(job, "SessionLocal", Session)
    monkeypatch.setattr(job, "BlockRepository", lambda _db: repo)
    monkeypatch.setattr(job, "compute_function", fake_compute)
    monkeypatch.setattr(
        job, "free_routing_provider", lambda: SimpleNamespace(provider_name="MOCK_ROUTING", request_count=0)
    )
    monkeypatch.setattr(
        "app.adapters.parking.hdb_availability.CarparkAvailabilityProvider", FakeAvailability
    )
    monkeypatch.setattr("app.repositories.carpark_repository.CarparkRepository", lambda _db: object())
    args = argparse.Namespace(
        features=FEATURE, town=None, limit=0, max_requests=0, force=False, max_incomplete_attempts=0
    )
    report = job.cmd_measure(args)
    assert sorted(computed) == ["B", "C"]  # A is definitive; B was incomplete; C never measured
    assert report[FEATURE]["blocks_selected"] == 2
