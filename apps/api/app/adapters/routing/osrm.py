"""Self-hosted OSRM routing (car profile) for free route-flexibility measurements.

OSRM runs locally on an OpenStreetMap extract of Singapore, so requests cost
nothing and have no quota. It supplies driving alternatives with geometry and
road names only: OSM travel times are free-flow estimates, never traffic-aware,
and every other routing capability raises ``RoutingUnavailableError``.

Geometry is requested as a precision-5 encoded polyline, the same encoding
the overlap code already decodes for other providers.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import httpx

from app.adapters.routing.base import (
    RouteMatrixResponse,
    RouteMode,
    RouteResult,
    RouteStep,
    RoutingProvider,
    RoutingProviderError,
    RoutingUnavailableError,
)
from app.core.config import settings

PROVIDER_NAME = "OSRM_ROUTING"
MAX_ALTERNATIVES = 3


def parse_osrm_routes(payload: dict[str, Any], retrieved_at: datetime) -> list[RouteResult]:
    """Parse an OSRM ``route`` response into fastest-first ``RouteResult`` objects."""
    code = payload.get("code") if isinstance(payload, dict) else None
    if code in ("NoRoute", "NoSegment"):
        raise RoutingUnavailableError(f"OSRM found no driving route ({code})", PROVIDER_NAME)
    if code != "Ok" or not isinstance(payload.get("routes"), list) or not payload["routes"]:
        raise RoutingProviderError(f"OSRM returned an unusable response ({code})", PROVIDER_NAME)
    results: list[RouteResult] = []
    for index, route in enumerate(payload["routes"]):
        duration, distance = route.get("duration"), route.get("distance")
        if isinstance(duration, bool) or not isinstance(duration, (int, float)):
            continue
        if isinstance(distance, bool) or not isinstance(distance, (int, float)):
            continue
        steps: list[RouteStep] = []
        for leg in route.get("legs") or []:
            for step in leg.get("steps") or []:
                name = (step.get("name") or step.get("ref") or "").strip()
                steps.append(
                    RouteStep(
                        instruction=name,
                        mode="DRIVE",
                        distance_metres=int(round(step.get("distance") or 0)),
                        duration_minutes=round(float(step.get("duration") or 0) / 60, 2),
                    )
                )
        results.append(
            RouteResult(
                duration_minutes=round(float(duration) / 60, 2),
                distance_metres=int(round(distance)),
                transfers=None,
                walking_minutes=None,
                route_steps=steps,
                provider=PROVIDER_NAME,
                departure_time=None,
                arrival_time=None,
                traffic_aware=False,
                warnings=["OSRM driving time is an OpenStreetMap free-flow estimate, not traffic-aware."],
                encoded_polyline=route.get("geometry") or None,
                is_alternative=index > 0,
                retrieved_at=retrieved_at,
            )
        )
    if not results:
        raise RoutingProviderError("OSRM returned no usable route", PROVIDER_NAME)
    results.sort(key=lambda item: item.duration_minutes)
    return results


class OsrmRoutingProvider(RoutingProvider):
    provider_name = PROVIDER_NAME

    def __init__(self, *, base_url: str | None = None, client: httpx.Client | None = None) -> None:
        self._base_url = (base_url or settings.osrm_base_url).rstrip("/")
        self._client = client or httpx.Client(timeout=20.0)
        self._owns_client = client is None
        self.request_count = 0

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

    def is_up(self) -> bool:
        try:
            response = self._client.get(
                f"{self._base_url}/route/v1/driving/103.8198,1.3521;103.8298,1.3621", params={"overview": "false"}
            )
        except httpx.HTTPError:
            return False
        return response.status_code == 200

    def _routes(
        self, origin: tuple[float, float], destination: tuple[float, float], alternatives: int
    ) -> list[RouteResult]:
        coords = f"{origin[1]:.6f},{origin[0]:.6f};{destination[1]:.6f},{destination[0]:.6f}"
        params = {
            "alternatives": str(alternatives) if alternatives else "false",
            "overview": "full",
            "geometries": "polyline",
            "steps": "true",
        }
        self.request_count += 1
        try:
            response = self._client.get(f"{self._base_url}/route/v1/driving/{coords}", params=params)
        except httpx.HTTPError as exc:
            raise RoutingProviderError("OSRM request failed", PROVIDER_NAME, retryable=True) from exc
        if response.status_code == 400:
            # OSRM answers 400 with a code such as NoRoute / NoSegment.
            try:
                return parse_osrm_routes(response.json(), datetime.now(UTC))
            except ValueError as exc:
                raise RoutingProviderError("OSRM rejected the request", PROVIDER_NAME) from exc
        if response.status_code != 200:
            raise RoutingProviderError(
                f"OSRM returned HTTP {response.status_code}",
                PROVIDER_NAME,
                retryable=response.status_code >= 500,
                http_status=response.status_code,
            )
        try:
            payload = response.json()
        except ValueError as exc:
            raise RoutingProviderError("OSRM returned invalid JSON", PROVIDER_NAME) from exc
        return parse_osrm_routes(payload, datetime.now(UTC))

    def get_driving_alternatives(
        self, origin: tuple[float, float], destination: tuple[float, float], departure_time: datetime | None = None
    ) -> list[RouteResult]:
        """Fastest route first, then up to three alternatives (one request)."""
        return self._routes(origin, destination, MAX_ALTERNATIVES)

    def get_baseline_driving_route(self, origin: tuple[float, float], destination: tuple[float, float]) -> RouteResult:
        return self._routes(origin, destination, 0)[0]

    def get_driving_route(
        self,
        origin: tuple[float, float],
        destination: tuple[float, float],
        departure_time: datetime,
        traffic_aware: bool = True,
    ) -> RouteResult:
        if traffic_aware:
            raise RoutingUnavailableError("OSRM has no traffic-aware routing", PROVIDER_NAME)
        return self.get_baseline_driving_route(origin, destination)

    def get_walking_route(self, origin: tuple[float, float], destination: tuple[float, float]) -> RouteResult:
        raise RoutingUnavailableError("OSRM is only used for driving alternatives", PROVIDER_NAME)

    def get_transit_route(
        self, origin: tuple[float, float], destination: tuple[float, float], departure_time: datetime
    ) -> RouteResult:
        raise RoutingUnavailableError("OSRM has no public-transport routing", PROVIDER_NAME)

    def get_route_matrix(
        self,
        origins: list[tuple[float, float]],
        destinations: list[tuple[float, float]],
        mode: RouteMode,
        departure_time: datetime | None = None,
    ) -> RouteMatrixResponse:
        raise RoutingUnavailableError("OSRM matrix is not used", PROVIDER_NAME)
