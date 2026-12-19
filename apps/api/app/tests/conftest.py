"""Shared test setup."""

from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def _isolated_cost_guards():
    """Give every test a fresh in-memory provider usage counter and rate limiter.

    Tests that exercise the PostgreSQL counter itself install
    ``DatabaseUsageStore`` explicitly.
    """
    from app.core.rate_limit import reset_rate_limits
    from app.services import provider_usage

    previous = provider_usage.set_usage_store(provider_usage.InMemoryUsageStore())
    reset_rate_limits()
    yield
    provider_usage.set_usage_store(previous)
    reset_rate_limits()
