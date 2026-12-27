"""Mapbox Directions ``driving-traffic`` client for typical peak-hour driving times.

Used only for the capped peak-hour delay measurement. Requests ask for a fixed
future weekday departure (``depart_at``), for which Mapbox returns typical
historic traffic rather than live conditions. Every request is reserved on a
hard monthly counter first (see ``request_counter``), so the free tier
(100,000 requests a month) can never be passed by accident. The access token
is read from settings and is never logged, printed or placed in an error.
"""

from __future__ import annotations

import time
from datetime import datetime
from typing import Any

import httpx

from app.adapters.routing.base import RoutingProviderError, RoutingUnavailableError
from app.adapters.routing.request_counter import MonthlyRequestCounter
from app.core.config import settings
from app.engines.time_utils import SINGAPORE_TZ

PROVIDER_NAME = "MAPBOX_DRIVING_TRAFFIC"
BASE_URL = "https://api.mapbox.com/directions/v5/mapbox/driving-traffic"
FREE_TIER_MONTHLY_REQUESTS = 100_000
MIN_INTERVAL_SECONDS = 0.25  # default; settings.mapbox_min_request_interval_seconds overrides it


class MapboxTrafficClient:
    provider_name = PROVIDER_NAME

    def __init__(
        self,
        *,
        token: str | None = None,
        counter: MonthlyRequestCounter | None = None,
        client: httpx.Client | None = None,
        run_cap: int = 0,
    ) -> None:
        self._token = token if token is not None else settings.mapbox_access_token
        if not self._token:
            raise RoutingProviderError("MAPBOX_ACCESS_TOKEN is not set", PROVIDER_NAME)
        self._counter = counter or MonthlyRequestCounter(
            settings.mapbox_request_counter_path,
            settings.mapbox_monthly_request_cap,
            hard_ceiling=FREE_TIER_MONTHLY_REQUESTS,
        )
        self._client = client or httpx.Client(timeout=20.0)
        self._owns_client = client is None
        self._run_cap = run_cap
        self._last_request = 0.0
        self.request_count = 0

    @property
    def counter(self) -> MonthlyRequestCounter:
        return self._counter

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

    def driving_minutes(
        self, origin: tuple[float, float], destination: tuple[float, float], depart_at: datetime
    ) -> float:
        """Typical driving minutes (traffic-aware) for a future departure; coordinates are (lat, lng)."""
        return parse_driving_minutes(self._directions(origin, destination, depart_at, {"overview": "false"}))

    def driving_way(
        self, origin: tuple[float, float], destination: tuple[float, float], depart_at: datetime
    ) -> dict[str, Any]:
        """The same drive as ``driving_minutes``, with its length and its line for a map."""
        payload = self._directions(origin, destination, depart_at, {"overview": "simplified", "geometries": "polyline"})
        seconds = round(parse_driving_minutes(payload) * 60)
        route = payload["routes"][0]
        step = {"kind": "drive", "seconds": seconds, "metres": route.get("distance"), "path": route.get("geometry")}
        return {"seconds": seconds, "steps": [step]}

    def _directions(
        self, origin: tuple[float, float], destination: tuple[float, float], depart_at: datetime, extra: dict[str, str]
    ) -> dict[str, Any]:
        if self._run_cap and self.request_count >= self._run_cap:
            from app.adapters.routing.request_counter import RequestCapExceeded

            raise RequestCapExceeded(f"Run request cap of {self._run_cap} reached")
        self._counter.reserve()  # raises RequestCapExceeded before anything is sent
        self.request_count += 1
        interval = max(MIN_INTERVAL_SECONDS, settings.mapbox_min_request_interval_seconds)
        wait = interval - (time.monotonic() - self._last_request)
        if wait > 0:
            time.sleep(wait)
        self._last_request = time.monotonic()
        coords = f"{origin[1]:.6f},{origin[0]:.6f};{destination[1]:.6f},{destination[0]:.6f}"
        params = {
            "access_token": self._token,
            "depart_at": depart_at.astimezone(SINGAPORE_TZ).strftime("%Y-%m-%dT%H:%M"),
            "alternatives": "false",
            **extra,
        }
        try:
            response = self._client.get(f"{BASE_URL}/{coords}", params=params)
        except httpx.HTTPError:
            # Never chain the original error: its text contains the request URL and token.
            raise RoutingProviderError("Mapbox request failed", PROVIDER_NAME, retryable=True) from None
        if response.status_code != 200:
            raise RoutingProviderError(
                f"Mapbox returned HTTP {response.status_code}",
                PROVIDER_NAME,
                retryable=response.status_code in (429, 500, 502, 503, 504),
                http_status=response.status_code,
            )
        return response.json()


def parse_driving_minutes(payload: dict[str, Any]) -> float:
    code = payload.get("code") if isinstance(payload, dict) else None
    if code == "NoRoute":
        raise RoutingUnavailableError("Mapbox found no driving route", PROVIDER_NAME)
    routes = payload.get("routes") if isinstance(payload, dict) else None
    if code != "Ok" or not routes:
        raise RoutingProviderError(f"Mapbox returned an unusable response ({code})", PROVIDER_NAME)
    duration = routes[0].get("duration")
    if isinstance(duration, bool) or not isinstance(duration, (int, float)):
        raise RoutingProviderError("Mapbox route had no duration", PROVIDER_NAME)
    return round(float(duration) / 60, 2)
