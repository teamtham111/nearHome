"""Peak-hour delay from Mapbox ``driving-traffic`` typical traffic.

For a block, the drive time to two destinations (its selected baseline
major-road entry and CBD (Raffles Place), the first regional destination of the
OSRM route-flexibility measurement) is requested for a fixed future Tuesday at the
peak hour and at a mid-morning off-peak hour. Future departures return typical
historic traffic, so the answer does not depend on when the job runs.

Peak delay per destination is peak minutes minus off-peak minutes. The ranked
value is the mean over destinations of that delay floored at zero (typical
estimates can differ by noise; a "negative delay" is not a benefit). Raw
per-destination figures stay in the evidence. 4 requests per block.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from statistics import fmean
from typing import Any, Protocol

from app.adapters.routing.base import RoutingUnavailableError
from app.domain.enums import ComponentStatus, Provenance
from app.domain.transport_models import ComponentResult, not_assessed
from app.engines.driving.route_flexibility_osm import FLEX_CONFIG
from app.engines.time_utils import next_weekday_named_at_hour

COMPONENT_NAME = "peak_delay_mapbox"
PEAK_DESTINATIONS = FLEX_CONFIG.destinations[:1]  # CBD (Raffles Place)
REQUESTS_PER_BLOCK = 2 * (1 + len(PEAK_DESTINATIONS))


@dataclass(frozen=True)
class PeakDelayConfig:
    weekday: int = 1  # Tuesday
    peak_hour: int = 8
    off_peak_hour: int = 11
    weight: float = 0.0


PEAK_CONFIG = PeakDelayConfig()


def config_signature() -> dict[str, Any]:
    return {**asdict(PEAK_CONFIG), "destinations": [list(d) for d in PEAK_DESTINATIONS]}


class DrivingMinutesClient(Protocol):
    provider_name: str

    def driving_minutes(
        self, origin: tuple[float, float], destination: tuple[float, float], depart_at: Any
    ) -> float: ...


def _score_for_delay(minutes: float) -> float:
    if minutes <= 1:
        return 95.0
    if minutes <= 3:
        return 80.0
    if minutes <= 6:
        return 65.0
    if minutes <= 10:
        return 50.0
    return 35.0


def compute_peak_delay_mapbox(
    latitude: float,
    longitude: float,
    client: DrivingMinutesClient,
    entry: tuple[str, float, float],
    config: PeakDelayConfig = PEAK_CONFIG,
) -> ComponentResult:
    """Peak delay for one block. Request failures raise (nothing stored, a rerun retries)."""
    peak_at = next_weekday_named_at_hour(config.weekday, config.peak_hour)
    off_at = next_weekday_named_at_hour(config.weekday, config.off_peak_hour)
    targets = [(f"Selected entry: {entry[0]}", entry[1], entry[2]), *PEAK_DESTINATIONS]
    evidence: list[dict[str, Any]] = []
    delays: list[float] = []
    for label, lat, lng in targets:
        try:
            peak = client.driving_minutes((latitude, longitude), (lat, lng), peak_at)
            off = client.driving_minutes((latitude, longitude), (lat, lng), off_at)
        except RoutingUnavailableError:
            evidence.append({"destination": label, "no_route": True})
            continue
        delay = round(peak - off, 2)
        delays.append(max(0.0, delay))
        evidence.append({"destination": label, "peak_minutes": peak, "off_peak_minutes": off, "delay_minutes": delay})
    if not delays:
        return not_assessed(COMPONENT_NAME, config.weight, "Mapbox found no driving route to any destination.")
    mean_delay = round(fmean(delays), 2)
    return ComponentResult(
        name=COMPONENT_NAME,
        value={
            "peak_delay_minutes": mean_delay,
            "destinations_routed": len(delays),
            "peak_departure": peak_at.isoformat(),
            "off_peak_departure": off_at.isoformat(),
            "provider": client.provider_name,
            "traffic_aware": True,
        },
        score=_score_for_delay(mean_delay),
        weight=config.weight,
        status=ComponentStatus.CALCULATED,
        explanation=(
            f"Typical Tuesday {config.peak_hour:02d}:00 drives take {mean_delay:.1f} min longer than at "
            f"{config.off_peak_hour:02d}:00, averaged over {len(delays)} destinations."
        ),
        limitations=[
            "Typical historic traffic for a fixed weekday from Mapbox; not live conditions or a reliability measure.",
            "Delay is peak minus off-peak per destination, floored at zero, then averaged.",
        ],
        evidence=evidence,
        source="Mapbox Directions driving-traffic (typical traffic, fixed future departures)",
        provenance=Provenance.ROUTED_LIVE,
        confidence="medium",
    )
