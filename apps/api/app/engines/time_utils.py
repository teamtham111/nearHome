"""Shared departure-time helpers for traffic-aware routing requests.

Both Public Transport (personal journeys) and Driving components need a
concrete future departure time to ask Google for traffic-aware durations.
Centralised here so the "AM peak" / "off-peak" hour definitions live in one
place instead of being duplicated across engines.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

SINGAPORE_TZ = ZoneInfo("Asia/Singapore")


def next_occurrence_at_hour(hour: int, minute: int = 0) -> datetime:
    """Next future datetime (Singapore time) at the given local hour.

    Google's Routes API requires `departureTime` to be in the future, so a
    same-day "AM peak" request made at 9pm must roll over to tomorrow.
    """
    now = datetime.now(tz=SINGAPORE_TZ)
    candidate = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if candidate <= now:
        candidate += timedelta(days=1)
    return candidate


def next_weekday_occurrence_at_hour(hour: int, minute: int = 0) -> datetime:
    """Next future Monday-Friday datetime (Singapore time) at the given hour.

    Used where a scheduled timetable is queried for a representative weekday
    peak, so results do not depend on the time of day a job happens to run.
    """
    candidate = next_occurrence_at_hour(hour, minute)
    while candidate.weekday() >= 5:
        candidate += timedelta(days=1)
    return candidate


def next_weekday_named_at_hour(weekday: int, hour: int, minute: int = 0) -> datetime:
    """Next future occurrence (Singapore time) of ``weekday`` (Monday=0) at the given hour."""
    candidate = next_occurrence_at_hour(hour, minute)
    while candidate.weekday() != weekday:
        candidate += timedelta(days=1)
    return candidate
