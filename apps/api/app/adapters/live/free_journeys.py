"""Saved-place journeys from free providers instead of the Google route matrix.

* Public transport: OneMap routing (free). Scheduled bus and MRT timetables
  for the requested day and departure time; no live delays.
* Driving: Mapbox ``driving-traffic`` (100,000 free requests a month), which
  returns typical traffic for a future departure. Each request is reserved on
  the shared monthly counter first, so the free tier cannot be passed.

There is no matrix endpoint on either, so each home is one request. A failed
home is reported as unavailable on its own; the others still succeed.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.adapters.base import RouteMatrixElement, RouteMatrixResult
from app.adapters.routing.base import RoutingProviderError, RoutingUnavailableError
from app.adapters.routing.request_counter import RequestCapExceeded
from app.services import provider_usage

ONEMAP_PROVIDER = "ONEMAP_ROUTING"
MAPBOX_PROVIDER = "MAPBOX_DRIVING_TRAFFIC"


class SharedMapboxCounter:
    """Mapbox request counter kept in the database, shared by every container."""

    def reserve(self, now: datetime | None = None) -> int:
        try:
            return provider_usage.reserve(provider_usage.MAPBOX_JOURNEYS, now=now)
        except provider_usage.UsageCapReached as exc:
            raise RequestCapExceeded(str(exc)) from None


class FreeJourneyRoutesAdapter:
    """Drop-in replacement for ``LiveGoogleRoutesAdapter.route_matrix`` for saved places."""

    provider = "FREE_JOURNEY_ROUTING"
    provider_name = provider
    gives_routes = True

    def __init__(self, *, transit=None, driving=None) -> None:
        self._transit = transit
        self._driving = driving

    def _transit_provider(self):
        if self._transit is None:
            from app.adapters.routing.onemap import OneMapRoutingProvider

            self._transit = OneMapRoutingProvider()
        return self._transit

    def _driving_client(self):
        if self._driving is None:
            from app.adapters.routing.mapbox import MapboxTrafficClient

            self._driving = MapboxTrafficClient(counter=SharedMapboxCounter())
        return self._driving

    def close(self) -> None:
        for client in (self._transit, self._driving):
            close = getattr(client, "close", None)
            if callable(close):
                close()

    def route_matrix(
        self,
        origins: list[tuple[float, float]],
        destination: tuple[float, float],
        mode: str,
        departure_at: datetime,
    ) -> RouteMatrixResult:
        departure = _future(departure_at)
        if mode == "PUBLIC_TRANSPORT":
            provider_label = ONEMAP_PROVIDER
            client = self._transit_provider()

            def ways(origin: tuple[float, float]) -> list[dict]:
                return client.get_transit_ways(origin, destination, departure)
        else:
            provider_label = MAPBOX_PROVIDER
            client = self._driving_client()

            def ways(origin: tuple[float, float]) -> list[dict]:
                return [client.driving_way(origin, destination, departure)]

        elements: list[RouteMatrixElement] = []
        for idx, origin in enumerate(origins):
            try:
                found = ways(origin)
            except RoutingUnavailableError:
                elements.append(RouteMatrixElement(idx, None, "UNAVAILABLE", "NO_ROUTE"))
                continue
            except (RoutingProviderError, RequestCapExceeded) as exc:
                elements.append(RouteMatrixElement(idx, None, "UNAVAILABLE", str(exc)[:100]))
                continue
            elements.append(RouteMatrixElement(idx, found[0]["seconds"], "AVAILABLE", None, {"ways": found}))
        return RouteMatrixResult(
            elements=elements,
            provider=provider_label,
            retrieved_at=datetime.now(UTC),
            resolved_departure_at=departure,
        )


def _future(departure: datetime) -> datetime:
    """Mapbox typical traffic needs a future departure: move a past one on by whole weeks."""
    now = datetime.now(UTC)
    while departure <= now:
        departure += timedelta(days=7)
    return departure
