"""Hard monthly request counter for a metered routing provider.

Every request is reserved *before* it is sent, so a crash, retry or failed
call still counts and the cap can never be exceeded by mistake. The count is
kept per calendar month (Asia/Singapore) in a small JSON file guarded by a
file lock, so separate processes share one count.
"""

from __future__ import annotations

import fcntl
import json
from datetime import datetime
from pathlib import Path

from app.engines.time_utils import SINGAPORE_TZ


class RequestCapExceeded(RuntimeError):
    """The configured request cap for this month is used up; nothing was sent."""


class MonthlyRequestCounter:
    def __init__(self, path: str | Path, cap: int, *, hard_ceiling: int | None = None) -> None:
        self.path = Path(path)
        self.cap = min(cap, hard_ceiling) if hard_ceiling is not None else cap
        if self.cap < 0:
            raise ValueError("request cap must not be negative")

    @staticmethod
    def month_key(now: datetime | None = None) -> str:
        return (now or datetime.now(SINGAPORE_TZ)).strftime("%Y-%m")

    def _locked(self, mutate):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with open(self.path, "a+") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            handle.seek(0)
            raw = handle.read()
            data = json.loads(raw) if raw.strip() else {}
            result = mutate(data)
            handle.seek(0)
            handle.truncate()
            handle.write(json.dumps(data, sort_keys=True))
            return result

    def used(self, now: datetime | None = None) -> int:
        return int(self._locked(lambda data: data.get(self.month_key(now), 0)))

    def reserve(self, now: datetime | None = None) -> int:
        """Count one request, or raise ``RequestCapExceeded`` without counting. Returns the month total."""
        key = self.month_key(now)

        def mutate(data: dict) -> int:
            current = int(data.get(key, 0))
            if current >= self.cap:
                raise RequestCapExceeded(f"Request cap of {self.cap} for {key} reached ({current} used)")
            data[key] = current + 1
            return current + 1

        return int(self._locked(mutate))

    def totals(self) -> dict[str, int]:
        return {k: int(v) for k, v in self._locked(lambda data: dict(data)).items()}
