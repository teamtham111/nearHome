"""A shared transit-journey cache for the nationwide Public Transport run.

Feeder journeys (bus stop to rail station, at a fixed departure) do not depend on the block, so
neighbouring blocks ask OneMap the same question many times. The cache answers a repeat with the stored
route: same origin, destination, departure and request parameters give the same ``RouteResult`` a fresh
request would, so measurements do not change. Only successful routes are stored; a failed request is
never cached. The cache is thread-safe and can be saved to and loaded from gzip-compressed JSON, so a
restarted task (or another task) reuses it.
"""

from __future__ import annotations

import gzip
import json
import threading
from datetime import datetime
from typing import Any

from app.adapters.routing.base import RouteResult
from app.adapters.routing.onemap import SINGAPORE_TZ, TRANSIT_REQUEST_SIGNATURE, _route_from_cache, _route_to_cache


def transit_key(
    origin: tuple[float, float], destination: tuple[float, float], departure_time: datetime, provider: str
) -> str:
    local = departure_time.astimezone(SINGAPORE_TZ)
    return (
        f"{provider}|{TRANSIT_REQUEST_SIGNATURE}|{origin[0]:.6f},{origin[1]:.6f}|"
        f"{destination[0]:.6f},{destination[1]:.6f}|{local.isoformat()}"
    )


class JourneyCache:
    def __init__(self) -> None:
        self._data: dict[str, dict[str, Any]] = {}
        self._lock = threading.Lock()
        self.hits = 0
        self.misses = 0
        self.loaded = 0

    def get(self, key: str) -> dict[str, Any] | None:
        with self._lock:
            found = self._data.get(key)
            if found is None:
                self.misses += 1
            else:
                self.hits += 1
            return found

    def set(self, key: str, value: dict[str, Any]) -> None:
        with self._lock:
            self._data[key] = value

    def __len__(self) -> int:
        return len(self._data)

    def load(self, blob: bytes | None) -> int:
        if not blob:
            return 0
        entries = json.loads(gzip.decompress(blob).decode())
        with self._lock:
            self._data.update(entries)
        self.loaded += len(entries)
        return len(entries)

    def dump(self) -> bytes:
        with self._lock:
            return gzip.compress(json.dumps(self._data, default=str).encode())

    def hit_rate(self) -> float:
        total = self.hits + self.misses
        return self.hits / total if total else 0.0


class CachingRoutingProvider:
    """Wraps a routing provider; ``get_transit_route`` is answered from the cache when it can be."""

    def __init__(self, inner: Any, cache: JourneyCache) -> None:
        self._inner = inner
        self.cache = cache

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    def get_transit_route(
        self, origin: tuple[float, float], destination: tuple[float, float], departure_time: datetime
    ) -> RouteResult:
        key = transit_key(origin, destination, departure_time, self._inner.provider_name)
        cached = self.cache.get(key)
        if cached is not None:
            return _route_from_cache(cached)
        result = self._inner.get_transit_route(origin, destination, departure_time)
        self.cache.set(key, _route_to_cache(result))
        return result
