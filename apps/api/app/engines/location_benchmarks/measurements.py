"""Underlying measurements behind NearHome's existing location features.

Each entry names a raw measurement that the existing engines already
calculate, how to read it from the stored component result, and which
direction is better. No new metric is introduced: every value below is a
field the Public Transport or baseline Driving engines already produce.

Two are not in a stored result: ``pt_direct_bus_areas_within_60_min`` and
``pt_bus_areas_within_60_min`` are worked out from the LTA bus data for every
registered block and read from ``BUS_AREA_COUNTS``. Both count the same areas,
so allowing a change never gives fewer than the direct buses alone.

Only the eleven approved measurements are ranked. Each is a separate
comparison; no overall transport or driving ranking is created and the
bus measurements are never combined.

Features that cannot sensibly be ranked are listed in ``UNRANKED_FEATURES``
with the reason, so the UI and docs can disclose them.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Any, Literal

from app.engines.driving.major_road_geometry import BACKUP_MAX_SHARED_FRACTION, shared_drive_fraction

Direction = Literal["lower", "higher"]
FeatureSet = Literal["public_transport", "driving_baseline", "driving_route_flexibility", "driving_peak_delay"]

# Bump when an extraction below changes meaning. Stored measurements carry the
# feature-set calculation version; this version covers the extraction layer.
MEASUREMENT_VERSION = "measurements-v8"

# Written by apps/web/scripts/rank-bus-areas.mjs, which uses the same code as the results page's map.
BUS_AREA_COUNTS = Path(__file__).resolve().parents[5] / "data_pipeline" / "fixtures" / "bus_area_counts.json"
BUS_AREA_COLUMNS = {"pt_direct_bus_areas_within_60_min": 0, "pt_bus_areas_within_60_min": 1}

BASELINE_MEASUREMENT = "baseline_estimated_driving_time"
# Mock routing is only ever used in demo mode, which is never published.
# GOOGLE_ROUTES is accepted only for the non-traffic baseline: the few blocks OneMap cannot route to the
# road use Google Routes with routingPreference TRAFFIC_UNAWARE. Traffic-aware (AM-peak) results are
# still refused below, whatever the provider.
COMPARABLE_DRIVING_PROVIDERS = ("ONEMAP_ROUTING", "MOCK_ROUTING", "GOOGLE_ROUTES")


@dataclass(frozen=True)
class MeasuredValue:
    """One block's measurement.

    ``status`` is ``measured`` for a numeric value, ``worst`` when the engine
    calculated a genuine "no practical option" result (ranked below every
    numeric value, tied with other ``worst`` blocks), or ``unavailable`` when
    the calculation failed or was not assessed. Unavailable values never enter
    a comparison group and are never treated as zero.
    """

    value: float | None
    status: Literal["measured", "worst", "unavailable"]
    reason: str | None = None
    # Real expected minutes (walk + wait, ...) shown to people when ``value`` is
    # a weighted cost used only for ranking.
    display_value: float | None = None


@dataclass(frozen=True)
class MeasurementDefinition:
    key: str
    feature_set: FeatureSet
    component: str
    label: str
    unit: str
    direction: Direction
    # None when the value comes from ``block_table_values`` instead of a stored result.
    extract: Callable[[dict[str, Any]], MeasuredValue] | None
    comparison_phrase: str = "Better than"

    @property
    def lower_is_better(self) -> bool:
        return self.direction == "lower"

    def describe(self) -> dict[str, Any]:
        return {
            "key": self.key,
            "feature_set": self.feature_set,
            "component": self.component,
            "label": self.label,
            "unit": self.unit,
            "direction": self.direction,
            "comparison_phrase": self.comparison_phrase,
        }


_ASSESSED = {"calculated", "estimated"}


def _component(rollup: dict[str, Any], name: str) -> dict[str, Any] | None:
    for component in rollup.get("components") or []:
        if component.get("name") == name:
            return component
    return None


def _assessed_value(rollup: dict[str, Any], name: str) -> tuple[dict[str, Any] | None, str | None]:
    component = _component(rollup, name)
    if component is None:
        return None, f"{name} was not calculated"
    if str(component.get("status")) not in _ASSESSED or component.get("score") is None:
        return None, f"{name} status {component.get('status')}"
    value = component.get("value")
    return (value if isinstance(value, dict) else {}), None


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _genuine_none(rollup: dict[str, Any], name: str) -> dict[str, Any] | None:
    """The marker for "data loaded, routing fine, nothing there"; failures never carry it."""
    component = _component(rollup, name)
    value = (component or {}).get("value")
    if isinstance(value, dict) and value.get("genuine_none"):
        return value
    return None


def _field(component: str, field: str) -> Callable[[dict[str, Any]], MeasuredValue]:
    def extract(rollup: dict[str, Any]) -> MeasuredValue:
        none_marker = _genuine_none(rollup, component)
        if none_marker is not None and _number(none_marker.get(field)) is not None:
            return MeasuredValue(float(none_marker[field]), "measured", "genuinely none: nothing practical nearby")
        value, reason = _assessed_value(rollup, component)
        if value is None:
            return MeasuredValue(None, "unavailable", reason)
        number = _number(value.get(field))
        if number is None:
            return MeasuredValue(None, "unavailable", f"{component}.{field} missing")
        return MeasuredValue(number, "measured")

    return extract


def _access_cost(rollup: dict[str, Any]) -> MeasuredValue:
    value, reason = _assessed_value(rollup, "access")
    if value is None:
        return MeasuredValue(None, "unavailable", reason)
    selected = value.get("selected_access_path")
    if not selected:
        # Existing Access semantics: routing succeeded but no practical entry
        # path exists. That is a genuine worst result, not missing data.
        return MeasuredValue(None, "worst", "no practical bus or rail entry path")
    number = _number(selected.get("generalised_access_cost"))
    if number is None:
        return MeasuredValue(None, "unavailable", "generalised access cost missing")
    return MeasuredValue(number, "measured", display_value=_number(selected.get("total_expected_minutes")))


def _boarding_key(path: dict[str, Any]) -> str | None:
    """The stop or station a path is boarded at."""
    if path.get("access_mode") == "direct_walk":
        station = path.get("physical_station_id")
        return f"station:{station}" if station else None
    stop = path.get("bus_stop_code")
    return f"stop:{stop}" if stop else None


def _line_keys(path: dict[str, Any]) -> set[str]:
    """Everything a path depends on: its buses and/or the rail lines it reaches.

    A feeder bus path depends on its bus corridor AND the rail lines of the
    station it ends at, so a bus to another station on the same line is not
    independent of walking into a station on that line. Corridor ids include the
    boarding stop, so the bus numbers are what tie two stops of one bus together.
    """
    keys = {f"line:{line}" for line in path.get("direct_lines") or []}
    corridor = path.get("corridor_id")
    if corridor and path.get("access_mode") != "direct_walk":
        keys.add(f"corridor:{corridor}")
    return keys | _bus_keys(path)


def _bus_keys(path: dict[str, Any]) -> set[str]:
    services = [*(path.get("services") or []), *(path.get("feeder_services") or [])]
    return {f"bus:{item['service']}" for item in services if item.get("service")}


def _usual_keys(selected: dict[str, Any], evidence: list[dict[str, Any]]) -> set[str]:
    """What is out of use when the selected path's stop or station is down.

    That is every bus calling at the stop. Buses the selected path only changes
    to later still run, so they do not rule out a backup.
    """
    boarding = _boarding_key(selected)
    here = [p for p in evidence if boarding is not None and _boarding_key(p) == boarding]
    calling = set().union(*(_bus_keys({"services": p.get("services")}) for p in [selected, *here]))
    keys = _line_keys(selected)
    return {key for key in keys if not key.startswith("bus:")} | calling if calling else keys


def _backup_entry_cost(rollup: dict[str, Any]) -> MeasuredValue:
    """Cost of the best Access path independent of the selected one.

    Independent means a different boarding stop or station AND none of the
    buses at that stop or rail lines of the selected one. It uses only the paths
    Access already found. Access failed -> unavailable; Access succeeded but
    nothing independent -> worst.
    """
    component = _component(rollup, "access")
    value, reason = _assessed_value(rollup, "access")
    if value is None or component is None:
        return MeasuredValue(None, "unavailable", reason)
    selected = value.get("selected_access_path")
    if not selected:
        return MeasuredValue(None, "worst", "no practical entry path, so no backup")
    chosen_boarding = _boarding_key(selected)
    evidence = [p for p in component.get("evidence") or [] if isinstance(p, dict)]
    chosen_lines = _usual_keys(selected, evidence)
    paths = [p for p in evidence if _number(p.get("generalised_access_cost")) is not None]
    best: dict[str, Any] | None = None
    for path in paths:
        if path == selected:
            continue
        boarding = _boarding_key(path)
        lines = _line_keys(path)
        if boarding is None or not lines or boarding == chosen_boarding or lines & chosen_lines:
            continue
        if best is None or float(path["generalised_access_cost"]) < float(best["generalised_access_cost"]):
            best = path
    if best is None:
        return MeasuredValue(None, "worst", "no independent backup entry path")
    return MeasuredValue(
        float(best["generalised_access_cost"]), "measured", display_value=_number(best.get("total_expected_minutes"))
    )


def _mrt_stations_within_30(rollup: dict[str, Any]) -> MeasuredValue:
    if _genuine_none(rollup, "mrt_reach") is not None:
        return MeasuredValue(0.0, "measured", "genuinely none: no qualifying rail entry")
    value, reason = _assessed_value(rollup, "mrt_reach")
    if value is None:
        return MeasuredValue(None, "unavailable", reason)
    parts = [
        _number(value.get(key))
        for key in ("zero_transfer_30", "one_transfer_30_incremental", "multi_transfer_30_incremental")
    ]
    if any(part is None for part in parts):
        return MeasuredValue(None, "unavailable", "MRT reach bucket counts missing")
    return MeasuredValue(float(sum(part for part in parts if part is not None)), "measured")


def _baseline_major_road(rollup: dict[str, Any]) -> MeasuredValue:
    """Only non-traffic baselines are comparable (OneMap; Google where OneMap cannot route); AM-peak never is."""
    value, reason = _assessed_value(rollup, "major_road_access")
    if value is None:
        return MeasuredValue(None, "unavailable", reason)
    if value.get("measurement") != BASELINE_MEASUREMENT or value.get("traffic_aware"):
        return MeasuredValue(None, "unavailable", "not a baseline major-road measurement")
    if value.get("provider") not in COMPARABLE_DRIVING_PROVIDERS:
        return MeasuredValue(None, "unavailable", f"provider {value.get('provider')} is not comparable")
    number = _number(value.get("baseline_duration_minutes"))
    if number is None:
        return MeasuredValue(None, "unavailable", "baseline duration missing")
    return MeasuredValue(number, "measured")


def _next_road_extra_minutes(rollup: dict[str, Any]) -> MeasuredValue:
    """How much longer the best backup drive to a major road is than the usual one.

    The backup is the quickest validated entry whose drive shares at most two thirds of the usual drive, so it still
    helps when the usual way is jammed. It may join another major road, or the same one by another path. Both
    drives come from the entries the baseline already routed. None among them is a genuine worst result, unless
    a routing request failed and could still have found one.
    """
    nearest = _baseline_major_road(rollup)
    if nearest.value is None:
        return nearest
    component = _component(rollup, "major_road_access") or {}
    entries = [
        item
        for item in component.get("evidence") or []
        if not item.get("rejected") and _number(item.get("baseline_driving_duration_minutes")) is not None
    ]
    usual = next((item for item in entries if item.get("selected")), None)
    if usual is None or not usual.get("encoded_polyline"):
        return MeasuredValue(None, "unavailable", "the usual drive has no saved path")
    others = sorted(
        (item for item in entries if item is not usual and item.get("encoded_polyline")),
        key=lambda item: item["baseline_driving_duration_minutes"],
    )
    for item in others:
        shared = shared_drive_fraction(usual["encoded_polyline"], item["encoded_polyline"])
        if shared is not None and shared <= BACKUP_MAX_SHARED_FRACTION:
            return MeasuredValue(max(0.0, item["baseline_driving_duration_minutes"] - nearest.value), "measured")
    summary = (component.get("value") or {}).get("rejection_summary") or {}
    if summary.get("retryable_failed_requests"):
        return MeasuredValue(None, "unavailable", "some drives could not be measured, so a backup may exist")
    return MeasuredValue(None, "worst", "no drive to a major road that avoids most of the usual one")


def _route_flexibility_extra_minutes(rollup: dict[str, Any]) -> MeasuredValue:
    """Extra minutes of the best independent practical alternative (OSRM), averaged over destinations.

    No independent practical alternative to any destination is a genuine worst
    result; an OSRM failure leaves the block unavailable.
    """
    value, reason = _assessed_value(rollup, "route_flexibility_osm")
    if value is None:
        return MeasuredValue(None, "unavailable", reason)
    if value.get("provider") != "OSRM_ROUTING":
        return MeasuredValue(None, "unavailable", f"provider {value.get('provider')} is not comparable")
    if value.get("no_independent_alternative"):
        return MeasuredValue(None, "worst", "no practical independent alternative route to any destination")
    number = _number(value.get("extra_minutes_best_independent_alternative"))
    if number is None:
        return MeasuredValue(None, "unavailable", "extra minutes missing")
    return MeasuredValue(number, "measured")


def _peak_delay_minutes(rollup: dict[str, Any]) -> MeasuredValue:
    value, reason = _assessed_value(rollup, "peak_delay_mapbox")
    if value is None:
        return MeasuredValue(None, "unavailable", reason)
    number = _number(value.get("peak_delay_minutes"))
    if number is None:
        return MeasuredValue(None, "unavailable", "peak delay missing")
    return MeasuredValue(number, "measured")


MEASUREMENTS: tuple[MeasurementDefinition, ...] = (
    MeasurementDefinition(
        "pt_access_cost_minutes",
        "public_transport",
        "access",
        "Time to enter the public-transport network",
        "access score",
        "lower",
        _access_cost,
    ),
    MeasurementDefinition(
        "pt_direct_bus_corridors",
        "public_transport",
        "bus_coverage",
        "Distinct direct bus corridors",
        "corridors",
        "higher",
        _field("bus_coverage", "direct_corridors"),
    ),
    MeasurementDefinition(
        "pt_one_transfer_bus_corridors",
        "public_transport",
        "bus_coverage",
        "Extra bus corridors with one same-stop transfer",
        "corridors",
        "higher",
        _field("bus_coverage", "one_transfer_new_corridors"),
    ),
    MeasurementDefinition(
        "pt_direct_bus_areas_within_60_min",
        "public_transport",
        "bus_coverage",
        "Towns within 60 min by direct bus",
        "towns",
        "higher",
        None,
    ),
    MeasurementDefinition(
        "pt_bus_areas_within_60_min",
        "public_transport",
        "bus_coverage",
        "Towns within 60 min by bus, changing once at most",
        "towns",
        "higher",
        None,
    ),
    MeasurementDefinition(
        "pt_mrt_stations_within_30_min",
        "public_transport",
        "mrt_reach",
        "MRT/LRT stations within 30 rail minutes",
        "stations",
        "higher",
        _mrt_stations_within_30,
    ),
    MeasurementDefinition(
        "pt_backup_entry_cost_minutes",
        "public_transport",
        "access",
        "Backup entry time (best independent route)",
        "access score",
        "lower",
        _backup_entry_cost,
    ),
    MeasurementDefinition(
        "drive_major_road_baseline_minutes",
        "driving_baseline",
        "major_road_access",
        "Baseline estimated drive to a major road",
        "minutes",
        "lower",
        _baseline_major_road,
    ),
    MeasurementDefinition(
        "drive_next_road_extra_minutes",
        "driving_baseline",
        "major_road_access",
        "Extra drive to the next nearest major road",
        "minutes",
        "lower",
        _next_road_extra_minutes,
    ),
    MeasurementDefinition(
        "drive_route_flexibility_extra_minutes",
        "driving_route_flexibility",
        "route_flexibility_osm",
        "Extra minutes of the best independent alternative route",
        "minutes",
        "lower",
        _route_flexibility_extra_minutes,
    ),
    MeasurementDefinition(
        "drive_peak_delay_minutes",
        "driving_peak_delay",
        "peak_delay_mapbox",
        "Typical weekday peak-hour delay",
        "minutes",
        "lower",
        _peak_delay_minutes,
    ),
)

MEASUREMENTS_BY_KEY = {definition.key: definition for definition in MEASUREMENTS}

UNRANKED_FEATURES: tuple[dict[str, str], ...] = (
    {
        "feature": "public_transport.independent_fallback_count",
        "reason": (
            "The old 0-5 count of independent fallbacks barely separated blocks; it is kept as evidence only. "
            "The ranked measure is the backup entry time."
        ),
    },
    {
        "feature": "public_transport.overall",
        "reason": "Weighted composite of heuristic component scores, not a measurement; shown via its components.",
    },
    {
        "feature": "driving.overall",
        "reason": "Weighted composite of heuristic component scores, not a measurement; shown via its components.",
    },
    {
        "feature": "driving.route_flexibility",
        "reason": (
            "The Google version is fetched only for shortlisted homes and is not exhaustive, so it is evidence only. "
            "The ranked block comparison is the OSRM measurement drive_route_flexibility_extra_minutes."
        ),
    },
    {
        "feature": "driving.peak_hour_access_penalty",
        "reason": (
            "The Google estimate exists for shortlisted homes only and is evidence only. The ranked block "
            "comparison is the Mapbox measurement drive_peak_delay_minutes."
        ),
    },
    {
        "feature": "driving.parking",
        "reason": "Product decision: parking has no comparison. Walk, carparks and availability stay as evidence.",
    },
    {
        "feature": "schools",
        "reason": "Not part of the approved comparisons; school counts and distances stay as evidence.",
    },
    {
        "feature": "journeys",
        "reason": "Personal journeys depend on buyer destinations and departure times.",
    },
)


def extract_measurements(feature_set: str, payload: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Return ``{measurement_key: {value, status, reason}}`` for one feature set."""
    measured: dict[str, dict[str, Any]] = {}
    for definition in MEASUREMENTS:
        if definition.feature_set != feature_set or definition.extract is None:
            continue
        result = definition.extract(payload)
        measured[definition.key] = {
            "value": result.value,
            "status": result.status,
            "reason": result.reason,
            "display_value": result.display_value,
        }
    return measured


@cache
def _bus_area_counts() -> dict[str, list[int]]:
    return json.loads(BUS_AREA_COUNTS.read_text())["blocks"]


def block_table_values(key: str) -> dict[str, float]:
    """``{block_key: value}`` for a measurement that is worked out for every block at once."""
    column = BUS_AREA_COLUMNS[key]
    return {block: float(counts[column]) for block, counts in _bus_area_counts().items()}
