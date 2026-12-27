"""Saved-place journey times reused across sessions for the same trip."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models.orm import JourneyRouteCacheORM

# About 11 m: every unit of an HDB block geocodes to the same key.
_KEY_DECIMALS = 4


def location_key(latitude: float, longitude: float) -> str:
    return f"{latitude:.{_KEY_DECIMALS}f},{longitude:.{_KEY_DECIMALS}f}"


class JourneyCacheRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    def get_many(
        self,
        origin_keys: list[str],
        destination_key: str,
        mode: str,
        day_type: str,
        departure_time_local: time,
        max_age: timedelta,
        now: datetime | None = None,
    ) -> dict[str, JourneyRouteCacheORM]:
        if not origin_keys:
            return {}
        cutoff = (now or datetime.now(UTC)) - max_age
        rows = self.db.scalars(
            select(JourneyRouteCacheORM).where(
                JourneyRouteCacheORM.origin_key.in_(sorted(set(origin_keys))),
                JourneyRouteCacheORM.destination_key == destination_key,
                JourneyRouteCacheORM.mode == mode,
                JourneyRouteCacheORM.day_type == day_type,
                JourneyRouteCacheORM.departure_time_local == departure_time_local,
                JourneyRouteCacheORM.retrieved_at >= cutoff,
                JourneyRouteCacheORM.duration_seconds.is_not(None),
            )
        ).all()
        return {row.origin_key: row for row in rows}

    def put(
        self,
        *,
        origin_key: str,
        destination_key: str,
        mode: str,
        day_type: str,
        departure_time_local: time,
        duration_seconds: int,
        provider: str,
        provider_status: str | None,
        retrieved_at: datetime,
        route: dict[str, Any] | None = None,
    ) -> None:
        values = {
            "origin_key": origin_key,
            "destination_key": destination_key,
            "mode": mode,
            "day_type": day_type,
            "departure_time_local": departure_time_local,
            "duration_seconds": duration_seconds,
            "provider": provider,
            "provider_status": provider_status,
            "route_json": route,
            "retrieved_at": retrieved_at,
        }
        statement = insert(JourneyRouteCacheORM).values(**values)
        statement = statement.on_conflict_do_update(
            constraint="uq_journey_route_cache_trip",
            set_={
                "duration_seconds": statement.excluded.duration_seconds,
                "provider": statement.excluded.provider,
                "provider_status": statement.excluded.provider_status,
                "route_json": statement.excluded.route_json,
                "retrieved_at": statement.excluded.retrieved_at,
            },
        )
        self.db.execute(statement)
