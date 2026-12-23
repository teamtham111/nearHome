"""Rate limits must hold when a caller forges its address or starts new sessions."""

from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.config import settings
from app.core.rate_limit import RateLimitMiddleware


@pytest.fixture
def client():
    app = FastAPI()
    app.add_middleware(RateLimitMiddleware, max_requests=5)

    @app.post("/api/v1/sessions/{session_id}/smart-paste")
    def smart_paste(session_id: str) -> dict:
        return {"session_id": session_id}

    return TestClient(app)


def _paste(client, forwarded_for: str) -> int:
    path = f"/api/v1/sessions/{uuid4()}/smart-paste"
    return client.post(path, headers={"X-Forwarded-For": forwarded_for}).status_code


def test_forged_forwarded_addresses_do_not_reset_the_limit(client):
    codes = [_paste(client, f"9.9.9.{i}, 203.0.113.7") for i in range(10)]
    assert codes == [200] * 5 + [429] * 5
    assert _paste(client, "203.0.113.8") == 200


def test_ipv6_callers_share_a_limit_per_network(client):
    codes = [_paste(client, f"2001:db8:1:2::{i:x}") for i in range(1, 8)]
    assert codes == [200] * 5 + [429] * 2


def test_daily_client_cap_spans_sessions(client, monkeypatch):
    monkeypatch.setattr(settings, "smart_paste_daily_cap_per_client", 3)
    assert [_paste(client, "203.0.113.7") for _ in range(4)] == [200, 200, 200, 429]
    assert _paste(client, "203.0.113.8") == 200
