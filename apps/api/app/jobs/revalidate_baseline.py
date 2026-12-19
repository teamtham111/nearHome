"""Re-validate stored baselines under the 55 m "hugging the road" rule, with no OneMap or Google calls.

Reads a downloaded results directory (``results/`` + ``meta/``) from the cloud job, and for every block looks at
the rejected candidates it stored. A rejected candidate whose sustained run is within the near band and that
stayed within the closeness limit is now valid; if it sorts ahead of the selected entry (or the block had none)
the block's baseline entry changes. Unchanged blocks are carried over. Route flexibility (local OSRM) and peak
delay (Mapbox, hard-capped) are re-run only for blocks whose entry changed.

    python -m app.jobs.revalidate_baseline --source DIR --out DIR [--compute] [--mapbox-cap 500]

Without ``--compute`` it only reports which blocks would change.
"""

from __future__ import annotations

import argparse
import copy
import gzip
import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.adapters.routing.base import RoutingProviderError
from app.adapters.routing.mapbox import MapboxTrafficClient
from app.adapters.routing.osrm import OsrmRoutingProvider
from app.adapters.routing.request_counter import MonthlyRequestCounter, RequestCapExceeded
from app.adapters.transport_data.major_road_network import SlaOsmMajorRoadMappingStore
from app.engines.driving.major_road_access import _score_for_minutes, entry_point_to_dict
from app.engines.driving.major_road_geometry import NEAR_ROAD_REASON
from app.engines.driving.peak_delay_mapbox import compute_peak_delay_mapbox
from app.engines.driving.route_flexibility_osm import compute_route_flexibility_osm
from app.engines.transport_config import DRIVING_CONFIG
from app.services.block_features import calculation_version, source_fingerprint

FEATURES = ("driving_baseline", "driving_route_flexibility", "driving_peak_delay")
REJECTED = "no_sustained_sla_major_road_overlap"


def load_latest(source: Path) -> dict[tuple[str, str], dict[str, Any]]:
    latest: dict[tuple[str, str], dict[str, Any]] = {}
    for path in sorted((source / "results").rglob("*.jsonl.gz")):
        for line in gzip.decompress(path.read_bytes()).decode().splitlines():
            record = json.loads(line)
            key = (record["block_key"], record["town_code"])
            if key not in latest or record["computed_at"] >= latest[key]["computed_at"]:
                latest[key] = record
    return latest


def newly_valid(evidence: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(candidates the new rule accepts, candidates whose diagnostics are too thin to decide)."""
    cfg = DRIVING_CONFIG
    accepted, unclear = [], []
    for item in evidence:
        if item.get("reason") != REJECTED:
            continue
        sustained = item.get("sustained_overlap_metres")
        approach = item.get("closest_approach_to_road_metres")
        if sustained is None:
            unclear.append(item)
        elif cfg.major_road_near_sustained_overlap_m <= sustained < cfg.major_road_min_sustained_overlap_m:
            if approach is None:
                unclear.append(item)
            elif approach <= cfg.major_road_near_max_closest_approach_m:
                accepted.append(item)
    return accepted, unclear


def sort_key(duration: float, distance: float, road_id: str, candidate_id: str) -> tuple[float, float, str, str]:
    return duration, distance, road_id, candidate_id


def apply_change(
    record: dict[str, Any], accepted: list[dict[str, Any]], entries: dict[str, Any], template: dict[str, Any]
) -> bool:
    """Make the best newly valid candidate the block's selected entry if it beats the current one."""
    component = record["baseline"]["components"][0]
    evidence = component["evidence"]
    value = component.get("value") or {}

    def key_of(item: dict[str, Any]) -> tuple[float, float, str, str]:
        entry = entries.get(item["candidate_id"])
        road_id = entry.major_road_id if entry else item.get("sla_major_road_id", "")
        if "reason" in item:
            return sort_key(
                item["routed_duration_minutes"], item["routed_distance_metres"], road_id, item["candidate_id"]
            )
        return sort_key(
            item["baseline_driving_duration_minutes"],
            item["baseline_driving_distance_metres"],
            road_id,
            item["candidate_id"],
        )

    pool = [item for item in accepted if item["candidate_id"] in entries]
    if not pool:
        return False
    best = min(pool, key=key_of)
    selected = next((item for item in evidence if item.get("selected")), None)
    if selected is not None and key_of(best) >= key_of(selected):
        return False

    entry = entries[best["candidate_id"]]
    duration, distance = best["routed_duration_minutes"], best["routed_distance_metres"]
    promoted = {
        "selected": True,
        "sla_major_road_name": entry.name,
        "sla_major_road_id": entry.major_road_id,
        "osm_entry_node": entry.node_id,
        "candidate_id": entry.candidate_id,
        "catalogue_target_latitude": best["catalogue_target_latitude"],
        "catalogue_target_longitude": best["catalogue_target_longitude"],
        "baseline_driving_distance_metres": distance,
        "baseline_driving_duration_minutes": duration,
        "provider": "ONEMAP_ROUTING",
        "traffic_aware": False,
        "retrieved_at": None,
        "encoded_polyline": None,  # not stored for rejected candidates
        "sustained_overlap_metres": best["sustained_overlap_metres"],
        "actual_access_latitude": None,
        "actual_access_longitude": None,
        "validation_reason": NEAR_ROAD_REASON,
        "route_end_shortfall_metres": best.get("route_end_shortfall_metres"),
        "closest_approach_to_road_metres": best.get("closest_approach_to_road_metres"),
        "revalidated_offline": True,
    }
    for item in evidence:
        if item.get("selected"):
            item["selected"] = False
    evidence[:] = [item for item in evidence if item is not best]
    evidence.insert(0, promoted)

    summary = dict(value.get("rejection_summary") or {})
    validated = int(summary.get("validated", 0)) + 1
    summary["validated"] = validated
    summary["rejected"] = max(0, int(summary.get("rejected", 0)) - 1)
    reasons = dict(summary.get("rejection_reasons") or {})
    if reasons.get(REJECTED, 0) > 0:
        reasons[REJECTED] -= 1
        if reasons[REJECTED] == 0:
            del reasons[REJECTED]
    summary["rejection_reasons"] = reasons
    candidates = list(value.get("candidate_entries") or [])
    candidates.append(entry_point_to_dict(entry))

    if component.get("status") != "calculated":
        for field in ("status", "weight", "source", "provenance", "confidence", "limitations"):
            component[field] = copy.deepcopy(template[field])
    component["status"] = "calculated"
    component["score"] = _score_for_minutes(duration)
    component["explanation"] = (
        f"Baseline estimated driving time of about {duration:.1f} min to a validated entry onto SLA Major Road "
        f"{entry.name}."
    )
    component["strengths"] = [
        f"{validated} candidate entr{'y' if validated == 1 else 'ies'} passed SLA-road geometry validation."
    ]
    component["value"] = {
        "measurement": template["value"]["measurement"],
        "provider": "ONEMAP_ROUTING",
        "traffic_aware": False,
        "selected_access_point": entry.name,
        "selected_major_road": entry.name,
        "routed_distance_metres": distance,
        "routed_duration_minutes": duration,
        "baseline_duration_minutes": duration,
        "actual_access_latitude": None,
        "actual_access_longitude": None,
        "catalogue_version": template["value"]["catalogue_version"],
        "selected_entry": entry_point_to_dict(entry),
        "candidate_entries": candidates,
        "rejection_summary": summary,
    }
    record["baseline"].pop("benchmark_incomplete", None)
    return True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--compute", action="store_true", help="re-run flexibility (OSRM) and peak delay (Mapbox)")
    parser.add_argument("--mapbox-cap", type=int, default=500)
    args = parser.parse_args(argv)
    source, out = Path(args.source), Path(args.out)

    latest = load_latest(source)
    mapping = SlaOsmMajorRoadMappingStore.load()
    entries = {e.candidate_id: e for road in mapping.roads_by_identifier.values() for e in road.entry_nodes}
    template = next(
        r["baseline"]["components"][0]
        for r in latest.values()
        if r["baseline"]["components"][0]["status"] == "calculated"
    )
    changed: list[tuple[str, str]] = []
    unclear: list[tuple[str, str]] = []
    before_status = {"calculated": 0, "other": 0}
    for key, record in latest.items():
        component = record["baseline"]["components"][0]
        before_status["calculated" if component["status"] == "calculated" else "other"] += 1
        accepted, thin = newly_valid(component.get("evidence") or [])
        if thin:
            unclear.append(key)
        if accepted:
            was_calculated = component["status"] == "calculated"
            old_minutes = (component.get("value") or {}).get("baseline_duration_minutes")
            if apply_change(record, accepted, entries, template):
                changed.append(key)
                record["_was"] = {"calculated": was_calculated, "minutes": old_minutes}
    report = {
        "blocks": len(latest),
        "baseline_before": before_status,
        "changed": len(changed),
        "changed_previously_unmeasured": sum(1 for k in changed if not latest[k]["_was"]["calculated"]),
        "unclear": len(unclear),
    }
    diffs = [
        latest[k]["_was"]["minutes"] - latest[k]["baseline"]["components"][0]["value"]["baseline_duration_minutes"]
        for k in changed
        if latest[k]["_was"]["calculated"]
    ]
    if diffs:
        report["minutes_saved_mean"] = round(sum(diffs) / len(diffs), 2)
        report["minutes_saved_max"] = round(max(diffs), 2)
    print(json.dumps(report), file=sys.stderr)
    if not args.compute:
        print(json.dumps({"changed_keys": changed, "unclear_keys": unclear}))
        return 0

    osrm = OsrmRoutingProvider()
    if not osrm.is_up():
        raise SystemExit("OSRM is not reachable")
    out.mkdir(parents=True, exist_ok=True)
    counter = MonthlyRequestCounter(out / "mapbox-counter.json", args.mapbox_cap)
    mapbox = MapboxTrafficClient(counter=counter)
    stats = {"flex": 0, "peak": 0, "errors": 0}
    now = datetime.now(UTC).isoformat()
    try:
        for key in changed:
            record = latest[key]
            component = record["baseline"]["components"][0]
            selected_entry = component["value"]["selected_entry"]
            point = entries[selected_entry["candidate_id"]]
            entry = (point.name, point.routing_coordinate[0], point.routing_coordinate[1])
            lat, lng = record["latitude"], record["longitude"]
            record["computed_at"] = now
            record["errors"] = []
            record.pop("route_flexibility", None)
            record.pop("peak_delay", None)
            try:
                flex = compute_route_flexibility_osm(lat, lng, osrm, entry)
                record["route_flexibility"] = {"components": [flex.to_dict()], "routing_provider": osrm.provider_name}
                stats["flex"] += 1
            except RoutingProviderError as exc:
                record["errors"].append(f"route_flexibility: {type(exc).__name__}")
            try:
                peak = compute_peak_delay_mapbox(lat, lng, mapbox, entry)
                record["peak_delay"] = {"components": [peak.to_dict()], "routing_provider": mapbox.provider_name}
                stats["peak"] += 1
            except RequestCapExceeded:
                record["errors"].append("peak_delay: RequestCapExceeded")
                break
            except RoutingProviderError as exc:
                record["errors"].append(f"peak_delay: {type(exc).__name__}")
            record["incomplete"] = bool(record["errors"])
    finally:
        stats["mapbox_requests"] = mapbox.request_count
        stats["osrm_requests"] = osrm.request_count
        mapbox.close()
        osrm.close()
    print(json.dumps(stats), file=sys.stderr)

    results = out / "results" / "ALL"
    results.mkdir(parents=True, exist_ok=True)
    lines = []
    for record in latest.values():
        record.pop("_was", None)
        lines.append(json.dumps(record, default=str))
    (results / "revalidated.jsonl.gz").write_bytes(gzip.compress("\n".join(lines).encode()))
    (out / "meta").mkdir(exist_ok=True)
    (out / "meta" / "versions.json").write_text(
        json.dumps(
            {
                fs: {"calculation_version": calculation_version(fs), "source_fingerprint": source_fingerprint(fs)}
                for fs in FEATURES
            },
            indent=1,
        )
    )
    (out / "changed.json").write_text(json.dumps({"changed": changed, "unclear": unclear}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
