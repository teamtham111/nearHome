"""Simple in-memory rate limiting for expensive endpoints.

Two limits apply to the endpoints that start paid provider calls:

* a per-client limit per minute, against bursts;
* a per-session limit per Singapore day, so one visitor cannot use up the
  shared free allowance (``smart_paste_daily_cap_per_session`` and
  ``enrichment_daily_cap_per_session``).

Both are kept in memory, so they reset when the container restarts. The hard
stop that holds across restarts is the provider usage counter
(``app/services/provider_usage.py``).
"""

from __future__ import annotations

import re
import time
from collections import defaultdict
from datetime import datetime

from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint

from app.core.config import settings
from app.engines.time_utils import SINGAPORE_TZ

# session_id or client IP -> list of timestamps
_buckets: dict[str, list[float]] = defaultdict(list)
# (endpoint kind, session id, Singapore date) -> requests that day
_daily_counts: dict[tuple[str, str, str], int] = defaultdict(int)
_daily_counts_day: list[str] = [""]

RATE_LIMITED_PREFIXES = ("/api/v1/sessions/",)
RATE_LIMITED_SUFFIXES = (
    "/smart-paste",
    "/enrichment/start",
)

_SESSION_PATH = re.compile(r"/api/v1/sessions/(?P<session_id>[^/]+)/(?P<rest>.+)$")


def _too_many(detail: str) -> Response:
    return Response(
        content='{"detail":"' + detail + '"}',
        status_code=429,
        media_type="application/json",
    )


def reset_rate_limits() -> None:
    """Clear all in-memory counters (tests)."""
    _buckets.clear()
    _daily_counts.clear()
    _daily_counts_day[0] = ""


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, max_requests: int, window_seconds: int = 60) -> None:
        super().__init__(app)
        self.max_requests = max_requests
        self.window_seconds = window_seconds

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        path = request.url.path
        if request.method == "POST" and self._should_limit(path):
            key = request.client.host if request.client else "unknown"
            now = time.time()
            window_start = now - self.window_seconds
            hits = [t for t in _buckets[key] if t >= window_start]
            if len(hits) >= self.max_requests:
                return _too_many("Rate limit exceeded — try again shortly")
            daily = self._daily_key(path)
            if daily is not None:
                kind, cap = daily[0], daily[1]
                if _daily_counts[daily[2]] >= cap:
                    return _too_many(
                        "Daily limit for this comparison reached — enter details manually or try again tomorrow"
                        if kind == "smart_paste"
                        else "Daily limit for this comparison reached — try again tomorrow"
                    )
                _daily_counts[daily[2]] += 1
            hits.append(now)
            _buckets[key] = hits

        return await call_next(request)

    @staticmethod
    def _should_limit(path: str) -> bool:
        return "/smart-paste" in path or path.endswith("/enrichment/start")

    @staticmethod
    def _daily_key(path: str) -> tuple[str, int, tuple[str, str, str]] | None:
        match = _SESSION_PATH.search(path)
        if match is None:
            return None
        rest = match.group("rest")
        if rest.startswith("smart-paste"):
            kind, cap = "smart_paste", settings.smart_paste_daily_cap_per_session
        elif rest == "enrichment/start":
            kind, cap = "enrichment", settings.enrichment_daily_cap_per_session
        else:
            return None
        day = datetime.now(SINGAPORE_TZ).strftime("%Y-%m-%d")
        if _daily_counts_day[0] != day:
            # A new day: earlier days' counts are no longer needed.
            _daily_counts.clear()
            _daily_counts_day[0] = day
        return kind, cap, (kind, match.group("session_id"), day)
