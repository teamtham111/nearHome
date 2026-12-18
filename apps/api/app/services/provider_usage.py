"""Hard usage counters that keep metered providers inside their free allowance.

Every paid request is reserved here *before* it is sent. The reservation is a
single conditional ``UPDATE`` in PostgreSQL, so concurrent workers and
containers share one count and the cap can never be passed by a race. When a
cap is reached the request is refused with ``UsageCapReached`` and nothing is
sent; callers turn that into their normal "provider unavailable" result.

If the counter itself cannot be reached, the request is refused as well:
staying inside the free tier matters more than one result.

Periods use Singapore calendar months or days. Providers reset their free
allowance on their own calendar (Google's is the US Pacific month), so the
default caps sit at about 80% of the allowance to absorb that offset.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol

from app.core.config import settings
from app.core.logging import get_logger
from app.engines.time_utils import SINGAPORE_TZ

logger = get_logger(__name__)

Window = Literal["month", "day"]


class UsageCapReached(RuntimeError):
    """The cap for this provider and period is used up; nothing was sent."""

    def __init__(self, provider: str, period: str, cap: int | None, *, counter_unavailable: bool = False) -> None:
        self.provider = provider
        self.period = period
        self.cap = cap
        self.counter_unavailable = counter_unavailable
        if counter_unavailable:
            message = f"{provider} usage counter is unavailable, so the request was not sent"
        else:
            message = f"{provider} free-tier cap of {cap} for {period} reached, so the request was not sent"
        super().__init__(message)


@dataclass(frozen=True)
class Budget:
    provider: str
    window: Window
    cap_setting: str
    description: str

    @property
    def cap(self) -> int | None:
        """The cap for one period, or None when the budget is counted but not limited."""
        value = int(getattr(settings, self.cap_setting))
        return None if value < 0 else value


GOOGLE_ROUTES = Budget(
    "google_routes", "month", "google_routes_monthly_request_cap", "Google Routes Compute Routes requests"
)
GOOGLE_ROUTE_MATRIX = Budget(
    "google_route_matrix",
    "month",
    "google_route_matrix_monthly_element_cap",
    "Google Compute Route Matrix elements",
)
GOOGLE_PLACES = Budget("google_places", "month", "google_places_monthly_request_cap", "Google Places requests")
LLM = Budget("llm", "day", "llm_daily_request_cap", "Smart Paste LLM requests")
MAPBOX_JOURNEYS = Budget(
    "mapbox_journeys", "month", "mapbox_journeys_monthly_request_cap", "Mapbox requests for saved-place drives"
)

BUDGETS: tuple[Budget, ...] = (GOOGLE_ROUTES, GOOGLE_ROUTE_MATRIX, GOOGLE_PLACES, LLM, MAPBOX_JOURNEYS)


def period_key(window: Window, now: datetime | None = None) -> str:
    current = (now or datetime.now(SINGAPORE_TZ)).astimezone(SINGAPORE_TZ)
    return current.strftime("%Y-%m") if window == "month" else current.strftime("%Y-%m-%d")


class UsageStore(Protocol):
    def try_add(self, provider: str, period: str, units: int, cap: int) -> int | None:
        """Add ``units`` if the total stays within ``cap``. Returns the new total, or None if refused."""

    def used(self, provider: str, period: str) -> int: ...


class DatabaseUsageStore:
    """Shared PostgreSQL counter (``provider_usage``)."""

    def __init__(self, session_factory: Callable | None = None) -> None:
        self._session_factory = session_factory

    def _session(self):
        if self._session_factory is not None:
            return self._session_factory()
        from app.db.session import SessionLocal

        return SessionLocal()

    def try_add(self, provider: str, period: str, units: int, cap: int) -> int | None:
        from sqlalchemy import text

        with self._session() as db:
            db.execute(
                text(
                    "INSERT INTO provider_usage (provider, period, used, refused) "
                    "VALUES (:provider, :period, 0, 0) ON CONFLICT (provider, period) DO NOTHING"
                ),
                {"provider": provider, "period": period},
            )
            total = db.execute(
                text(
                    "UPDATE provider_usage SET used = used + :units, updated_at = now() "
                    "WHERE provider = :provider AND period = :period AND used + :units <= :cap "
                    "RETURNING used"
                ),
                {"provider": provider, "period": period, "units": units, "cap": cap},
            ).scalar_one_or_none()
            if total is None:
                db.execute(
                    text(
                        "UPDATE provider_usage SET refused = refused + 1, updated_at = now() "
                        "WHERE provider = :provider AND period = :period"
                    ),
                    {"provider": provider, "period": period},
                )
            db.commit()
            return int(total) if total is not None else None

    def used(self, provider: str, period: str) -> int:
        from sqlalchemy import text

        with self._session() as db:
            value = db.execute(
                text("SELECT used FROM provider_usage WHERE provider = :provider AND period = :period"),
                {"provider": provider, "period": period},
            ).scalar_one_or_none()
            return int(value or 0)


class InMemoryUsageStore:
    """Process-local counter for tests."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.counts: dict[tuple[str, str], int] = {}

    def try_add(self, provider: str, period: str, units: int, cap: int) -> int | None:
        with self._lock:
            current = self.counts.get((provider, period), 0)
            if current + units > cap:
                return None
            self.counts[(provider, period)] = current + units
            return current + units

    def used(self, provider: str, period: str) -> int:
        with self._lock:
            return self.counts.get((provider, period), 0)


# Stands in for "no cap" in the store's comparison; far above any real use.
_UNLIMITED = 2**31 - 1

_store: UsageStore = DatabaseUsageStore()


def set_usage_store(store: UsageStore) -> UsageStore:
    """Swap the counter backend (tests). Returns the previous store."""
    global _store
    previous = _store
    _store = store
    return previous


def get_usage_store() -> UsageStore:
    return _store


def reserve(budget: Budget, units: int = 1, *, now: datetime | None = None) -> int:
    """Count ``units`` against ``budget`` or raise ``UsageCapReached`` without counting."""
    if units <= 0:
        return 0
    period = period_key(budget.window, now)
    cap = budget.cap
    try:
        total = _store.try_add(budget.provider, period, units, _UNLIMITED if cap is None else cap)
    except Exception as exc:
        logger.error("provider_usage_counter_unavailable", provider=budget.provider, error_type=type(exc).__name__)
        if cap is None:
            # Counted only for reporting: a counter outage must not block it.
            return 0
        raise UsageCapReached(budget.provider, period, cap, counter_unavailable=True) from None
    if total is None:
        logger.warning("provider_usage_cap_reached", provider=budget.provider, period=period, cap=cap, units=units)
        raise UsageCapReached(budget.provider, period, cap)
    if cap and total >= cap * 0.9 and total - units < cap * 0.9:
        logger.warning("provider_usage_near_cap", provider=budget.provider, period=period, cap=cap, used=total)
    return total


def usage_summary(now: datetime | None = None) -> list[dict[str, object]]:
    """Current usage for every budget, for the usage endpoint and logs."""
    rows: list[dict[str, object]] = []
    for budget in BUDGETS:
        period = period_key(budget.window, now)
        try:
            used: int | None = _store.used(budget.provider, period)
        except Exception:
            used = None
        rows.append(
            {
                "provider": budget.provider,
                "description": budget.description,
                "period": period,
                "window": budget.window,
                "used": used,
                "cap": budget.cap,
                "remaining": None if used is None or budget.cap is None else max(0, budget.cap - used),
            }
        )
    return rows
