"""Simple in-memory rate limiting for expensive endpoints.

Three limits apply to the endpoints that start paid provider calls:

* a per-client limit per minute, against bursts;
* a per-session limit per Singapore day (``smart_paste_daily_cap_per_session``
  and ``enrichment_daily_cap_per_session``);
* a per-client limit per Singapore day, so starting new sessions does not reset
  the previous one (``smart_paste_daily_cap_per_client`` and
  ``enrichment_daily_cap_per_client``).

A client is a network address, see ``client_key``. All limits are kept in
memory, so they reset when the container restarts. The hard stop that holds
across restarts is the provider usage counter
(``app/services/provider_usage.py``).
"""

from __future__ import annotations

import ipaddress
import re
import time
from collections import defaultdict
from datetime import datetime

from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint

from app.core.config import settings
from app.engines.time_utils import SINGAPORE_TZ

# client key -> list of timestamps
_buckets: dict[str, list[float]] = defaultdict(list)
# (endpoint kind, session id or client key, Singapore date) -> requests that day
_daily_counts: dict[tuple[str, str, str], int] = defaultdict(int)
_daily_counts_day: list[str] = [""]

RATE_LIMITED_PREFIXES = ("/api/v1/sessions/",)
RATE_LIMITED_SUFFIXES = (
    "/smart-paste",
    "/enrichment/start",
)

_SESSION_PATH = re.compile(r"/api/v1/sessions/(?P<session_id>[^/]+)/(?P<rest>.+)$")


def client_key(request: Request) -> str:
    """The caller's address, in a form the caller cannot choose.

    Cloud Run appends the real address as the last ``X-Forwarded-For`` entry.
    Earlier entries, and ``request.client`` (which uvicorn fills from the first
    entry), are whatever the caller sent. IPv6 callers usually control a whole
    /64, so those addresses share one key.
    """
    forwarded = ",".join(request.headers.getlist("x-forwarded-for"))
    address = forwarded.rsplit(",", 1)[-1].strip()
    if not address:
        address = request.client.host if request.client else ""
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return "unknown"
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return str(ip.ipv4_mapped)
        return str(ipaddress.ip_network((ip, 64), strict=False))
    return str(ip)


def _drop_idle_buckets(window_start: float) -> None:
    for key in [key for key, hits in _buckets.items() if not hits or hits[-1] < window_start]:
        del _buckets[key]


def _too_many(detail: str) -> Response:
    return Response(
        content='{"detail":"' + detail + '"}',
        status_code=429,
        media_type="application/json",
    )


def _singapore_day() -> str:
    day = datetime.now(SINGAPORE_TZ).strftime("%Y-%m-%d")
    if _daily_counts_day[0] != day:
        # A new day: earlier days' counts are no longer needed.
        _daily_counts.clear()
        _daily_counts_day[0] = day
    return day


def within_daily_client_cap(request: Request, kind: str, cap: int) -> bool:
    """Count one use of ``kind`` by this client today, or return False at the cap."""
    counter = (f"{kind}_client", client_key(request), _singapore_day())
    if _daily_counts[counter] >= cap:
        return False
    _daily_counts[counter] += 1
    return True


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
            key = client_key(request)
            now = time.time()
            window_start = now - self.window_seconds
            _drop_idle_buckets(window_start)
            hits = [t for t in _buckets.get(key, []) if t >= window_start]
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
                client_cap = (
                    settings.smart_paste_daily_cap_per_client
                    if kind == "smart_paste"
                    else settings.enrichment_daily_cap_per_client
                )
                client_daily = (f"{kind}_client", key, daily[2][2])
                if _daily_counts[client_daily] >= client_cap:
                    return _too_many(
                        "Daily limit for your network reached — enter details manually or try again tomorrow"
                        if kind == "smart_paste"
                        else "Daily limit for your network reached — try again tomorrow"
                    )
                _daily_counts[daily[2]] += 1
                _daily_counts[client_daily] += 1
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
        return kind, cap, (kind, match.group("session_id"), _singapore_day())
