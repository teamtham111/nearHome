"""Look for a backup major road for blocks whose saved drives have none, using free OneMap driving routes.

The baseline stops routing once two entries validate, so a block can have a backup drive that was never tried.
``measure`` reads each such block's saved baseline and routes further untried entries, nearest first across roads,
until one validates and avoids enough of the usual drive (``BACKUP_MAX_SHARED_FRACTION``) or the per-block limit
is reached. It never writes to the database: each finished block is one line in the output file, and a rerun
skips blocks already there. A block with a failed request is not written, so a rerun tries it again.

    python -m app.jobs.backup_roads measure --out backup_roads.jsonl [--limit 20] [--cap 60000]

``apply`` adds the drives it found to the saved baselines and re-reads their measurements. The usual road and every
other measurement stay as they are, and each added drive is marked ``backup_search``. Without ``--write`` it only
reports what would change.

    python -m app.jobs.backup_roads apply --source backup_roads.jsonl [--write]
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.engine import make_url

from app.adapters.routing.base import RoutingProviderError, RoutingUnavailableError
from app.adapters.routing.onemap import OneMapRoutingProvider
from app.adapters.transport_data.major_road_network import (
    MajorRoadEntryPoint,
    MajorRoadMapping,
    SlaMajorRoad,
    SlaMajorRoadStore,
    SlaOsmMajorRoadMappingStore,
)
from app.db.session import SessionLocal, engine
from app.engines.driving.major_road_access import (
    diversify_by_road,
    entry_target_distance_to_road_metres,
    find_candidate_sla_major_roads,
)
from app.engines.driving.major_road_geometry import (
    BACKUP_MAX_SHARED_FRACTION,
    shared_drive_fraction,
    validate_sustained_major_road_entry,
)
from app.engines.location_benchmarks.measurements import extract_measurements
from app.engines.transport_config import DRIVING_CONFIG
from app.models.orm import BlockLocationFeatureORM
from app.services.block_features import calculation_version, compress_payload, decompress_payload

FEATURE_SET = "driving_baseline"
MEASURE = "drive_next_road_extra_minutes"
BATCH = 5


def major_road_component(payload: dict[str, Any]) -> dict[str, Any]:
    return next((c for c in payload.get("components") or [] if c.get("name") == "major_road_access"), {})


def untried_entries(
    latitude: float,
    longitude: float,
    evidence: list[dict[str, Any]],
    roads: tuple[SlaMajorRoad, ...],
    mapping: MajorRoadMapping,
) -> list[tuple[MajorRoadEntryPoint, SlaMajorRoad]]:
    """Entries the baseline considers for this block but never routed, nearest first, taking roads in turn."""
    config = DRIVING_CONFIG
    tried = {item.get("candidate_id") for item in evidence}
    by_id: dict[str, SlaMajorRoad] = {}
    points: list[MajorRoadEntryPoint] = []
    for road in find_candidate_sla_major_roads(
        roads, latitude, longitude, config.major_road_search_safety_radius_m, config.major_road_candidate_limit
    ):
        by_id[road.identifier] = road
        precomputed = mapping.road_for(road.identifier)
        for entry in precomputed.entry_nodes if precomputed else ():
            if entry.candidate_id in tried:
                continue
            distance = entry_target_distance_to_road_metres(entry.routing_coordinate, road)
            if distance <= config.major_road_entry_target_max_road_distance_m:
                points.append(entry)
    squash = math.cos(math.radians(latitude))
    points.sort(
        key=lambda point: (
            math.hypot(point.latitude - latitude, (point.longitude - longitude) * squash),
            point.candidate_id,
        )
    )
    return [(point, by_id[point.major_road_id]) for point in diversify_by_road(points)]


def search_block(
    block: dict[str, Any],
    routing: Any,
    roads: tuple[SlaMajorRoad, ...],
    mapping: MajorRoadMapping,
    limit: int,
) -> dict[str, Any]:
    """Route untried entries in batches until a batch holds a backup. Raises if a request fails for now."""
    found: list[dict[str, Any]] = []
    requests = 0
    has_backup = False
    candidates = untried_entries(block["latitude"], block["longitude"], block["evidence"], roads, mapping)[:limit]
    for start in range(0, len(candidates), BATCH):
        for point, road in candidates[start : start + BATCH]:
            requests += 1
            try:
                route = routing.get_baseline_driving_route(
                    (block["latitude"], block["longitude"]), point.routing_coordinate
                )
            except RoutingUnavailableError:
                continue  # a definite "no route": final
            except RoutingProviderError as error:
                if getattr(error, "http_status", None) == 404:
                    continue  # OneMap's other way of saying "no route"
                raise
            validation = validate_sustained_major_road_entry(route, road, point)
            if not validation.valid or not route.encoded_polyline:
                continue
            shared = shared_drive_fraction(block["usual_polyline"], route.encoded_polyline)
            has_backup = has_backup or (shared is not None and shared <= BACKUP_MAX_SHARED_FRACTION)
            found.append(
                {
                    "selected": False,
                    "backup_search": True,
                    "sla_major_road_name": point.name,
                    "sla_major_road_id": point.major_road_id,
                    "osm_entry_node": point.node_id,
                    "candidate_id": point.candidate_id,
                    "catalogue_target_latitude": point.routing_coordinate[0],
                    "catalogue_target_longitude": point.routing_coordinate[1],
                    "baseline_driving_distance_metres": route.distance_metres,
                    "baseline_driving_duration_minutes": route.duration_minutes,
                    "provider": route.provider,
                    "traffic_aware": False,
                    "retrieved_at": route.retrieved_at.isoformat() if route.retrieved_at else None,
                    "encoded_polyline": route.encoded_polyline,
                    "sustained_overlap_metres": validation.sustained_overlap_metres,
                    "actual_access_latitude": validation.actual_access_latitude,
                    "actual_access_longitude": validation.actual_access_longitude,
                    "validation_reason": validation.reason,
                    "route_end_shortfall_metres": validation.route_end_shortfall_metres,
                    "shared_with_usual_drive": None if shared is None else round(shared, 3),
                }
            )
        if has_backup:
            break
    return {
        "block_key": block["block_key"],
        "calculation_version": block["calculation_version"],
        "requests": requests,
        "untried": len(candidates),
        "has_backup": has_backup,
        "evidence": found,
    }


def blocks_without_backup(version: str) -> list[dict[str, Any]]:
    blocks = []
    with SessionLocal() as db:
        rows = db.execute(
            select(BlockLocationFeatureORM)
            .where(BlockLocationFeatureORM.feature_set == FEATURE_SET)
            .where(BlockLocationFeatureORM.calculation_version == version)
            .order_by(BlockLocationFeatureORM.block_key)
            .execution_options(yield_per=500)
        ).scalars()
        for row in rows:
            payload = decompress_payload(row.payload_gz) or {}
            if extract_measurements(FEATURE_SET, payload)[MEASURE]["status"] != "worst":
                continue
            evidence = major_road_component(payload).get("evidence") or []
            blocks.append(
                {
                    "block_key": row.block_key,
                    "calculation_version": version,
                    "latitude": row.origin_latitude,
                    "longitude": row.origin_longitude,
                    "evidence": evidence,
                    "usual_polyline": next(item["encoded_polyline"] for item in evidence if item.get("selected")),
                }
            )
    return blocks


def cmd_measure(args: argparse.Namespace) -> int:
    out = Path(args.out)
    done = {json.loads(line)["block_key"] for line in out.read_text().splitlines()} if out.exists() else set()
    blocks = [b for b in blocks_without_backup(calculation_version(FEATURE_SET)) if b["block_key"] not in done]
    if args.blocks:
        # A spread across the island rather than the first towns in the alphabet.
        blocks = blocks[:: max(1, len(blocks) // args.blocks)][: args.blocks]
    roads, mapping = SlaMajorRoadStore.load(), SlaOsmMajorRoadMappingStore.load()
    if not roads or mapping is None:
        raise SystemExit("Major road reference data is missing")
    print(json.dumps({"blocks_to_search": len(blocks), "already_done": len(done)}), flush=True)
    routing = OneMapRoutingProvider()
    stop = threading.Event()
    started = time.monotonic()
    finished = found = failed = in_a_row = 0

    def work(block: dict[str, Any]) -> dict[str, Any] | None:
        if stop.is_set() or routing.request_count >= args.cap:
            return None
        return search_block(block, routing, roads, mapping, args.limit)

    with out.open("a") as handle, ThreadPoolExecutor(max_workers=args.workers) as pool:
        for future in as_completed([pool.submit(work, block) for block in blocks]):
            try:
                record = future.result()
            except RoutingProviderError as error:
                failed += 1
                in_a_row += 1
                print(json.dumps({"failed": str(error)[:200]}), file=sys.stderr, flush=True)
                if in_a_row >= 20:
                    stop.set()  # OneMap is down or refusing: stop instead of hammering it
                continue
            if record is None:
                continue
            in_a_row = 0
            finished += 1
            found += record["has_backup"]
            handle.write(json.dumps(record) + "\n")
            handle.flush()
            if finished % 50 == 0 or finished == len(blocks):
                progress = {
                    "finished": finished,
                    "of": len(blocks),
                    "backup_found": found,
                    "failed": failed,
                    "requests": routing.request_count,
                    "minutes": round((time.monotonic() - started) / 60, 1),
                }
                print(json.dumps(progress), flush=True)
    summary = {
        "done": finished + len(done),
        "left": len(blocks) - finished,
        "backup_found": found,
        "failed": failed,
        "requests": routing.request_count,
        "stopped_early": stop.is_set() or routing.request_count >= args.cap,
    }
    print(json.dumps(summary), flush=True)
    return 1 if summary["left"] else 0


def add_drives(payload: dict[str, Any], record: dict[str, Any]) -> int:
    """Add the search's drives to a saved baseline, in place; drives already there are left alone."""
    evidence = major_road_component(payload)["evidence"]
    known = {item.get("candidate_id") for item in evidence}
    new = [item for item in record["evidence"] if item["candidate_id"] not in known]
    evidence.extend(new)
    return len(new)


def cmd_apply(args: argparse.Namespace) -> int:
    database = make_url(str(engine.url)).database
    if database != "nearhome_pilot" and not args.allow_db:
        raise SystemExit(f"Refusing to change database {database!r}; pass --allow-db to override.")
    version = calculation_version(FEATURE_SET)
    records = [json.loads(line) for line in Path(args.source).read_text().splitlines()]
    if any(record["calculation_version"] != version for record in records):
        raise SystemExit("The search was made for another baseline version; refusing to apply it.")
    counts = {"blocks": len(records), "drives_added": 0, "now_have_backup": 0, "still_none": 0, "missing_block": 0}
    with SessionLocal() as db:
        for record in records:
            row = db.execute(
                select(BlockLocationFeatureORM)
                .where(BlockLocationFeatureORM.feature_set == FEATURE_SET)
                .where(BlockLocationFeatureORM.calculation_version == version)
                .where(BlockLocationFeatureORM.block_key == record["block_key"])
            ).scalar_one_or_none()
            payload = decompress_payload(row.payload_gz) if row else None
            if row is None or payload is None:
                counts["missing_block"] += 1
                continue
            counts["drives_added"] += add_drives(payload, record)
            measured = extract_measurements(FEATURE_SET, payload)
            counts["now_have_backup" if measured[MEASURE]["status"] == "measured" else "still_none"] += 1
            if args.write:
                row.payload_gz = compress_payload(payload)
                row.measurements_json = {**(row.measurements_json or {}), MEASURE: measured[MEASURE]}
        if args.write:
            db.commit()
        else:
            db.rollback()
    print(json.dumps({"written": args.write, **counts}), flush=True)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    measure = sub.add_parser("measure", help="Route untried entries; reads the database, writes only the output file")
    measure.add_argument("--out", required=True)
    measure.add_argument("--limit", type=int, default=20, help="Most OneMap requests per block")
    measure.add_argument("--cap", type=int, default=60_000, help="Stop starting blocks after this many requests")
    measure.add_argument("--blocks", type=int, default=0, help="Only this many blocks, spread out, for a trial")
    measure.add_argument("--workers", type=int, default=6)
    measure.set_defaults(func=cmd_measure)
    apply = sub.add_parser("apply", help="Add the drives found to the saved baselines")
    apply.add_argument("--source", required=True)
    apply.add_argument("--write", action="store_true")
    apply.add_argument("--allow-db", action="store_true")
    apply.set_defaults(func=cmd_apply)
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
