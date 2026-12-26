"""Look for a backup major road for blocks whose saved drives have none, using free OneMap driving routes.

The baseline stops routing once two entries validate, so a block can have a backup drive that was never tried.
``export`` lists those blocks from the database into a store: a local directory or a ``gs://`` bucket. ``measure``
needs only the store, so it can run as a cloud job without the database. It routes further untried entries, nearest
first across roads, until one validates and avoids enough of the usual drive (``BACKUP_MAX_SHARED_FRACTION``) or the
per-block limit is reached. Results are saved every ``CHUNK`` blocks and a rerun skips blocks already saved. A block
with a failed request is not saved, so a rerun tries it again.

    python -m app.jobs.backup_roads export --store STORE
    python -m app.jobs.backup_roads measure --store STORE [--limit 20] [--cap 60000]

``apply`` adds the drives it found to the saved baselines and re-reads their measurements. The usual road and every
other measurement stay as they are, and each added drive is marked ``backup_search``. Without ``--write`` it only
reports what would change.

    python -m app.jobs.backup_roads apply --store STORE [--write]

A few blocks have a usual drive with a time but no saved path, so no backup can be judged for them. ``paths`` asks for
that drive again and saves only its path; its time stays as measured. An answer whose distance differs from the saved
one is another drive and is left out. ``--google N`` allows up to N Google Routes requests, only for drives OneMap
didn't settle. Then run ``export``, ``measure`` and ``apply`` with a new store for the blocks that still need a backup.

    python -m app.jobs.backup_roads paths [--google 0] [--write]
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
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
from app.jobs.cloud_store import open_store
from app.jobs.google_baseline_fallback import CappedGoogleBaseline
from app.models.orm import BlockLocationFeatureORM
from app.services.block_features import calculation_version, compress_payload, decompress_payload

FEATURE_SET = "driving_baseline"
MEASURE = "drive_next_road_extra_minutes"
BATCH = 5
CHUNK = 50
# How far a re-asked drive may differ from the saved one and still be the same drive.
PATH_TOLERANCE = 0.05
PATH_TOLERANCE_METRES = 30
BLOCKS_FILE = "backup-roads/blocks.jsonl.gz"
RESULTS = "backup-roads/results/"


def _pack(records: list[dict[str, Any]]) -> bytes:
    return gzip.compress("\n".join(json.dumps(record) for record in records).encode())


def _unpack(data: bytes) -> list[dict[str, Any]]:
    return [json.loads(line) for line in gzip.decompress(data).decode().splitlines() if line]


def saved_results(store: Any) -> dict[str, dict[str, Any]]:
    return {r["block_key"]: r for name in store.list(RESULTS) for r in _unpack(store.read(name) or gzip.compress(b""))}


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


def cmd_export(args: argparse.Namespace) -> int:
    blocks = blocks_without_backup(calculation_version(FEATURE_SET))
    open_store(args.store).write(BLOCKS_FILE, _pack(blocks))
    print(json.dumps({"exported": len(blocks)}), flush=True)
    return 0


def cmd_measure(args: argparse.Namespace) -> int:
    store = open_store(args.store)
    exported = store.read(BLOCKS_FILE)
    if exported is None:
        raise SystemExit(f"{BLOCKS_FILE} is missing from the store; run export first")
    done = saved_results(store)
    blocks = [block for block in _unpack(exported) if block["block_key"] not in done]
    if any(block["calculation_version"] != calculation_version(FEATURE_SET) for block in blocks):
        raise SystemExit("The blocks were exported for another baseline version; refusing to measure them.")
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
    buffer: list[dict[str, Any]] = []

    def flush() -> None:
        if buffer:
            store.write(f"{RESULTS}{time.time_ns()}.jsonl.gz", _pack(buffer))
            buffer.clear()

    def work(block: dict[str, Any]) -> dict[str, Any] | None:
        if stop.is_set() or routing.request_count >= args.cap:
            return None
        return search_block(block, routing, roads, mapping, args.limit)

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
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
            buffer.append(record)
            if len(buffer) >= CHUNK:
                flush()
                progress = {
                    "finished": finished,
                    "of": len(blocks),
                    "backup_found": found,
                    "failed": failed,
                    "requests": routing.request_count,
                    "minutes": round((time.monotonic() - started) / 60, 1),
                }
                print(json.dumps(progress), flush=True)
    flush()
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
    records = list(saved_results(open_store(args.store)).values())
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


def same_drive(saved: dict[str, Any], route: Any) -> bool:
    """Whether a new answer is the drive that was measured, going by its distance."""
    metres = saved.get("baseline_driving_distance_metres")
    if not route.encoded_polyline or not isinstance(metres, (int, float)):
        return False
    return abs(route.distance_metres - metres) <= max(PATH_TOLERANCE_METRES, PATH_TOLERANCE * metres)


def find_path(origin: tuple[float, float], usual: dict[str, Any], routers: list[Any]) -> tuple[str, str] | None:
    """The usual drive's path and who gave it, from the first router that answers with the same drive."""
    target = (usual["catalogue_target_latitude"], usual["catalogue_target_longitude"])
    for routing in routers:
        try:
            route = routing.get_baseline_driving_route(origin, target)
        except RoutingProviderError as error:
            print(json.dumps({"failed": str(error)[:200]}), file=sys.stderr, flush=True)
            continue
        if same_drive(usual, route):
            return route.encoded_polyline, route.provider
    return None


def cmd_paths(args: argparse.Namespace) -> int:
    database = make_url(str(engine.url)).database
    if database != "nearhome_pilot" and not args.allow_db:
        raise SystemExit(f"Refusing to change database {database!r}; pass --allow-db to override.")
    onemap = OneMapRoutingProvider()
    google = CappedGoogleBaseline(args.google) if args.google else None
    routers = [onemap, google] if google else [onemap]
    counts: dict[str, int] = {"no_path": 0, "found": 0, "now_have_backup": 0, "need_a_search": 0}
    left: list[str] = []
    with SessionLocal() as db:
        rows = db.execute(
            select(BlockLocationFeatureORM)
            .where(BlockLocationFeatureORM.feature_set == FEATURE_SET)
            .where(BlockLocationFeatureORM.calculation_version == calculation_version(FEATURE_SET))
            .order_by(BlockLocationFeatureORM.block_key)
            .execution_options(yield_per=500)
        ).scalars()
        for row in rows:
            payload = decompress_payload(row.payload_gz) or {}
            evidence = major_road_component(payload).get("evidence") or []
            usual = next((item for item in evidence if item.get("selected")), None)
            if usual is None or usual.get("encoded_polyline"):
                continue
            counts["no_path"] += 1
            path = find_path((row.origin_latitude, row.origin_longitude), usual, routers)
            if path is None:
                left.append(row.block_key)
                continue
            usual["encoded_polyline"], usual["path_provider"] = path
            counts["found"] += 1
            counts[path[1]] = counts.get(path[1], 0) + 1
            before = row.measurements_json or {}
            measured = extract_measurements(FEATURE_SET, payload)[MEASURE]
            counts["now_have_backup" if measured["status"] == "measured" else "need_a_search"] += 1
            if args.write:
                row.payload_gz = compress_payload(payload)
                row.measurements_json = {**before, MEASURE: measured}
        if args.write:
            db.commit()
        else:
            db.rollback()
    if google:
        google.close()
    summary = {"written": args.write, **counts, "google_requests": google.request_count if google else 0, "left": left}
    print(json.dumps(summary), flush=True)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    export = sub.add_parser("export", help="List the blocks with no backup; only reads the database")
    export.add_argument("--store", required=True)
    export.set_defaults(func=cmd_export)
    measure = sub.add_parser("measure", help="Route untried entries; needs only the store")
    measure.add_argument("--store", required=True)
    measure.add_argument("--limit", type=int, default=20, help="Most OneMap requests per block")
    measure.add_argument("--cap", type=int, default=60_000, help="Stop starting blocks after this many requests")
    measure.add_argument("--blocks", type=int, default=0, help="Only this many blocks, spread out, for a trial")
    measure.add_argument("--workers", type=int, default=6)
    measure.set_defaults(func=cmd_measure)
    apply = sub.add_parser("apply", help="Add the drives found to the saved baselines")
    apply.add_argument("--store", required=True)
    apply.add_argument("--write", action="store_true")
    apply.add_argument("--allow-db", action="store_true")
    apply.set_defaults(func=cmd_apply)
    paths = sub.add_parser("paths", help="Save the missing paths of usual drives")
    paths.add_argument("--google", type=int, default=0, help="Most Google requests, for what OneMap can't answer")
    paths.add_argument("--write", action="store_true")
    paths.add_argument("--allow-db", action="store_true")
    paths.set_defaults(func=cmd_paths)
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
