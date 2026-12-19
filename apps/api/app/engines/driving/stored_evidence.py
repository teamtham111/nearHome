"""Listing driving components built from a block's precomputed measurements.

The nationwide block run stores, for every HDB block, route flexibility from a
self-hosted OSRM (``route_flexibility_osm``) and typical peak-hour delay from
Mapbox (``peak_delay_mapbox``). A listing reuses them as its "Route
flexibility" and "Estimated peak-hour delay" components, so scoring a home
makes no paid routing call. When a block has no stored result yet, the
component is not assessed rather than requested live.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

from app.domain.transport_models import ComponentResult, not_assessed
from app.engines.transport_config import DRIVING_CONFIG, DrivingConfig

NOT_MEASURED_REASON = "Not yet measured for this block by the nationwide block run."


def stored_route_connectivity(
    stored: ComponentResult | None, config: DrivingConfig = DRIVING_CONFIG
) -> ComponentResult:
    weight = config.weight_route_connectivity
    if stored is None or not stored.is_assessed:
        return not_assessed("route_connectivity", weight, stored.explanation if stored else NOT_MEASURED_REASON)
    value: dict[str, Any] = dict(stored.value or {})
    # Field names the comparison view already reads for this row.
    value.setdefault("distinct_major_roads_reached", value.get("distinct_roads_used"))
    return replace(stored, name="route_connectivity", weight=weight, value=value)


def stored_peak_access_penalty(
    stored: ComponentResult | None, config: DrivingConfig = DRIVING_CONFIG
) -> ComponentResult:
    weight = config.weight_peak_access_penalty
    if stored is None or not stored.is_assessed:
        return not_assessed("peak_access_penalty", weight, stored.explanation if stored else NOT_MEASURED_REASON)
    value: dict[str, Any] = dict(stored.value or {})
    value.setdefault("penalty_minutes", value.get("peak_delay_minutes"))
    # The first destination is the block's selected major-road entry.
    evidence = [dict(item) for item in stored.evidence]
    entry = next((item for item in evidence if "peak_minutes" in item), None)
    if entry is not None:
        entry["selected"] = True
        entry.setdefault("peak_duration_minutes", entry.get("peak_minutes"))
        entry.setdefault("off_peak_duration_minutes", entry.get("off_peak_minutes"))
        entry.setdefault("penalty_minutes", value.get("penalty_minutes"))
    return replace(stored, name="peak_access_penalty", weight=weight, value=value, evidence=evidence)
