"""Free backfill, refresh and publication of block-level location benchmarks.

Run from ``apps/api``:

  python -m app.jobs.location_benchmarks load-registry
  python -m app.jobs.location_benchmarks status
  python -m app.jobs.location_benchmarks measure --features public_transport --town BH --limit 20
  python -m app.jobs.location_benchmarks measure --features driving_baseline --max-requests 2000
  python -m app.jobs.location_benchmarks reextract --features public_transport
  python -m app.jobs.location_benchmarks publish
  python -m app.jobs.location_benchmarks refresh

Only the free feature sets (``public_transport`` and ``driving_baseline``)
can be measured here, and only through the free routing provider (OneMap).
This job never constructs a paid provider and refuses to run if the free
provider is anything else, so it makes zero Google calls. Google route
flexibility and peak-hour evidence exist only for shortlisted homes in the
normal enrichment workflow and are never backfilled or ranked.

``measure`` skips blocks whose stored result is current (same calculation
version — which includes provider and time assumptions — same reference-data
fingerprint, and within its maximum age), so re-running it resumes an
interrupted backfill and is also the incremental refresh after source data
changes. A stored result that is incomplete because routing requests failed is
not current: it is kept as evidence (status "incomplete") and measured again by
later runs, at most ``--max-incomplete-attempts`` times in total. A result that
is incomplete for a deterministic reason (walking detours, definitive "no
route") or that genuinely found no access is final. ``reextract`` works out the
stored measurements again from the saved payloads after a measurement rule
changes; it only counts what would change unless ``--write`` is given. ``--max-requests``
bounds OneMap usage per run. ``publish`` rebuilds every comparison from stored
measurements without calling any provider.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path
from typing import Any

from sqlalchemy import select

from app.adapters.reference_data import FIXTURES
from app.core.config import settings
from app.db.session import SessionLocal
from app.engines.location_benchmarks.measurements import extract_measurements
from app.models.orm import BlockLocationFeatureORM
from app.repositories.block_repository import BlockRepository
from app.services.block_features import (
    BENCHMARK_FEATURE_SETS,
    DERIVED_FEATURE_SETS,
    FREE_FEATURE_SETS,
    MAPBOX_FEATURE_SETS,
    BlockFeatureService,
    calculation_version,
    decompress_payload,
    source_fingerprint,
)
from app.services.location_benchmarks import build_and_publish

FREE_PROVIDERS = {"ONEMAP_ROUTING", "MOCK_ROUTING", "FREE_ROUTING_UNAVAILABLE", "OSRM_ROUTING"}


class PaidProviderRefused(RuntimeError):
    pass


def free_routing_provider():
    """The only provider this job may use; a paid provider is refused outright."""
    from app.adapters.factory import get_free_routing_provider

    provider = get_free_routing_provider()
    if provider.provider_name not in FREE_PROVIDERS:
        raise PaidProviderRefused(f"Refusing to backfill with {provider.provider_name}")
    return provider


def compute_function(feature_set: str, block: Any, routing: Any, availability: Any, carpark_repo: Any):
    from app.engines.driving.engine import compute_driving_baseline
    from app.engines.public_transport.engine import compute_public_transport_model
    from app.services.enrichment_service import _rollup_to_field

    if feature_set == "public_transport":
        return lambda lat, lng: {
            **_rollup_to_field(compute_public_transport_model(lat, lng, routing, strict_incomplete=True)),
            "routing_provider": routing.provider_name,
        }
    if feature_set == "driving_baseline":
        return lambda lat, lng: {
            "components": [
                component.to_dict()
                for component in compute_driving_baseline(
                    lat,
                    lng,
                    routing,
                    availability_provider=availability,
                    history_lookup=carpark_repo.historical_summary,
                    listing_address=f"{block.block} {block.street}",
                )
            ],
            "routing_provider": routing.provider_name,
        }
    raise ValueError(f"{feature_set} is not a free block feature set")


def cmd_load_registry(args: argparse.Namespace) -> dict[str, Any]:
    payload = json.loads(Path(args.fixture).read_text())
    with SessionLocal() as db:
        count = BlockRepository(db).upsert_registry(payload["blocks"], payload["metadata"])
        db.commit()
    return {"loaded_blocks": count, "metadata": {k: v for k, v in payload["metadata"].items() if k != "town_legend"}}


def cmd_status(_args: argparse.Namespace) -> dict[str, Any]:
    with SessionLocal() as db:
        repo = BlockRepository(db)
        blocks = repo.residential_blocks()
        keys = {b.block_key for b in blocks}
        features: dict[str, Any] = {}
        for feature_set in BENCHMARK_FEATURE_SETS:
            version = calculation_version(feature_set)
            fingerprint = source_fingerprint(feature_set)
            current = repo.feature_keys(feature_set, version, fingerprint) & keys
            features[feature_set] = {
                "calculation_version": version,
                "source_fingerprint": fingerprint,
                "current_blocks": len(current),
                "coverage": round(len(current) / len(blocks), 4) if blocks else 0,
                **_incomplete_summary(repo.incomplete_features(feature_set, version, fingerprint), keys),
            }
        published = repo.published_version()
        return {
            "residential_blocks": len(blocks),
            "geocoded_blocks": sum(1 for b in blocks if b.latitude is not None),
            "features": features,
            "published_version": str(published.id) if published else None,
            "published_at": published.published_at.isoformat() if published and published.published_at else None,
        }


def cmd_measure(args: argparse.Namespace) -> dict[str, Any]:
    feature_sets = [f.strip() for f in args.features.split(",") if f.strip()]
    for feature_set in feature_sets:
        if feature_set not in BENCHMARK_FEATURE_SETS:
            raise SystemExit(
                f"{feature_set} cannot be backfilled: only {', '.join(BENCHMARK_FEATURE_SETS)} are block measurements."
            )
    if settings.demo_mode:
        print("WARNING: DEMO_MODE=true; results are demo data and will never be published.", file=sys.stderr)

    from app.adapters.parking.hdb_availability import CarparkAvailabilityProvider
    from app.repositories.carpark_repository import CarparkRepository

    routing = free_routing_provider()
    report: dict[str, Any] = {"routing_provider": routing.provider_name}
    try:
        with SessionLocal() as db:
            repo = BlockRepository(db)
            service = BlockFeatureService(repo)
            carpark_repo = CarparkRepository(db)
            availability = CarparkAvailabilityProvider() if "driving_baseline" in feature_sets else None
            blocks = [b for b in repo.residential_blocks() if b.latitude is not None and b.longitude is not None]
            if args.town:
                blocks = [b for b in blocks if b.town_code == args.town]
            budget_hit = False
            for feature_set in feature_sets:
                if feature_set in DERIVED_FEATURE_SETS:
                    report[feature_set] = measure_derived(feature_set, blocks, service, args, db)
                    continue
                todo = [
                    b
                    for b in blocks
                    if args.force
                    or service.needs_measurement(
                        b.block_key, feature_set, max_attempts=getattr(args, "max_incomplete_attempts", 0) or None
                    )
                ]
                if args.limit:
                    todo = todo[: args.limit]
                statuses: Counter[str] = Counter()
                for index, block in enumerate(todo, start=1):
                    if args.max_requests and getattr(routing, "request_count", 0) >= args.max_requests:
                        budget_hit = True
                        break
                    try:
                        outcome = service.get_or_compute(
                            block.block_key,
                            feature_set,
                            (block.latitude, block.longitude),
                            "hdb_registry_onemap",
                            compute_function(feature_set, block, routing, availability, carpark_repo),
                            computed_for="backfill",
                            reuse=False,
                            store_incomplete=True,
                        )
                        db.commit()
                        statuses[_outcome_status(outcome.payload)] += 1
                        if outcome.incomplete:
                            kind = "retryable" if outcome.incomplete.get("retryable") else "final"
                            statuses[f"incomplete_{kind}"] += 1
                    except Exception as exc:  # one block failing must not stop the backfill
                        db.rollback()
                        statuses[f"error:{type(exc).__name__}"] += 1
                    if index % 100 == 0:
                        print(f"{feature_set}: {index}/{len(todo)}", file=sys.stderr, flush=True)
                report[feature_set] = {"blocks_selected": len(todo), "outcomes": dict(statuses)}
                if budget_hit:
                    report["stopped"] = f"request budget of {args.max_requests} reached; re-run to resume"
                    break
            report["onemap_requests"] = getattr(routing, "request_count", None)
    finally:
        close = getattr(routing, "close", None)
        if callable(close):
            close()
    return report


def selected_entry_from_baseline(service: BlockFeatureService, block_key: str) -> tuple[str, float, float] | None:
    """(name, lat, lng) of the block's selected baseline major-road entry, or ``None`` if there is none."""
    from app.engines.driving.major_road_access import entry_point_from_dict

    stored = service.cached(block_key, "driving_baseline")
    if stored is None:
        return None
    major = next((c for c in stored.payload.get("components") or [] if c.get("name") == "major_road_access"), None)
    entry = ((major or {}).get("value") or {}).get("selected_entry")
    if not entry:
        return None
    point = entry_point_from_dict(entry)
    return point.name, point.routing_coordinate[0], point.routing_coordinate[1]


def measure_derived(
    feature_set: str, blocks: list[Any], service: BlockFeatureService, args: argparse.Namespace, db: Any
) -> dict[str, Any]:
    """Route flexibility (OSRM) or peak delay (Mapbox) for blocks that have a stored baseline entry."""
    from app.adapters.routing.request_counter import RequestCapExceeded

    if feature_set in MAPBOX_FEATURE_SETS:
        from app.adapters.routing.mapbox import MapboxTrafficClient
        from app.engines.driving.peak_delay_mapbox import REQUESTS_PER_BLOCK, compute_peak_delay_mapbox

        client: Any = MapboxTrafficClient(run_cap=args.max_requests or 0)
        per_block = REQUESTS_PER_BLOCK
        compute_for = compute_peak_delay_mapbox
    else:
        from app.adapters.routing.osrm import OsrmRoutingProvider
        from app.engines.driving.route_flexibility_osm import compute_route_flexibility_osm

        client = OsrmRoutingProvider()
        if not client.is_up():
            raise SystemExit("OSRM is not reachable at OSRM_BASE_URL; start it before measuring route flexibility.")
        per_block = 0
        compute_for = compute_route_flexibility_osm
    statuses: Counter[str] = Counter()
    entries: dict[str, tuple[str, float, float]] = {}
    todo = []
    for block in blocks:
        entry = selected_entry_from_baseline(service, block.block_key)
        if entry is None:
            continue  # no stored baseline entry yet; nothing to anchor on, nothing is requested
        if args.force or service.needs_measurement(block.block_key, feature_set, max_attempts=1):
            entries[block.block_key] = entry
            todo.append(block)
    if args.limit:
        todo = todo[: args.limit]
    statuses: Counter[str] = Counter()
    stopped = None
    try:
        for block in todo:
            entry = entries[block.block_key]
            if per_block:  # a metered provider: never start a block it cannot finish
                remaining = client.counter.cap - client.counter.used()
                if args.max_requests:
                    remaining = min(remaining, args.max_requests - client.request_count)
                if remaining < per_block:
                    stopped = f"request cap leaves {remaining} requests, fewer than the {per_block} one block needs"
                    break
            try:
                outcome = service.get_or_compute(
                    block.block_key,
                    feature_set,
                    (block.latitude, block.longitude),
                    "hdb_registry_onemap",
                    lambda la, lo, entry=entry: {
                        "components": [compute_for(la, lo, client, entry).to_dict()],
                        "routing_provider": client.provider_name,
                    },
                    computed_for="backfill",
                    reuse=False,
                )
                db.commit()
                statuses[_outcome_status(outcome.payload)] += 1
            except RequestCapExceeded as exc:
                db.rollback()
                stopped = str(exc)
                break
            except Exception as exc:  # one block failing must not stop the run
                db.rollback()
                statuses[f"error:{type(exc).__name__}"] += 1
    finally:
        client.close()
    result: dict[str, Any] = {"blocks_selected": len(todo), "outcomes": dict(statuses)}
    result["requests"] = client.request_count
    if feature_set in MAPBOX_FEATURE_SETS:
        result["mapbox_month_totals"] = client.counter.totals()
        result["mapbox_cap"] = client.counter.cap
    if stopped:
        result["stopped"] = stopped
    return result


def _incomplete_summary(rows: list[Any], keys: set[str]) -> dict[str, Any]:
    """Count stored incomplete evidence rows and say why they are incomplete."""
    limit = settings.block_feature_max_incomplete_attempts
    reasons: Counter[str] = Counter()
    retryable = exhausted = 0
    for row in rows:
        if row.block_key not in keys:
            continue
        state = (decompress_payload(row.payload_gz) or {}).get("benchmark_incomplete") or {}
        if state.get("routing_failed_requests"):
            reasons["routing_failed_requests"] += 1
        if state.get("walking_detours"):
            reasons["walking_detours"] += 1
        if state.get("retryable"):
            if int(state.get("attempts") or 1) < limit:
                retryable += 1
            else:
                exhausted += 1
    total = sum(1 for row in rows if row.block_key in keys)
    return {
        "incomplete_blocks": total,
        "incomplete_will_retry": retryable,
        "incomplete_retries_exhausted": exhausted,
        "incomplete_final": total - retryable - exhausted,
        "incomplete_reasons": dict(reasons),
    }


def _outcome_status(payload: dict[str, Any]) -> str:
    statuses = sorted({str(c.get("status")) for c in payload.get("components") or []})
    return "+".join(statuses) or "empty"


def cmd_reextract(args: argparse.Namespace) -> dict[str, Any]:
    """Work out stored measurements again from the saved payloads. Calls no provider."""
    if args.features not in BENCHMARK_FEATURE_SETS:
        raise SystemExit(f"Unknown feature set {args.features!r}; choose from {', '.join(BENCHMARK_FEATURE_SETS)}.")
    counts = {"blocks": 0, "blocks_changed": 0, "missing_payload": 0}
    changes: dict[str, Counter[str]] = {}
    with SessionLocal() as db:
        keys = db.scalars(
            select(BlockLocationFeatureORM.id)
            .where(BlockLocationFeatureORM.feature_set == args.features)
            .where(BlockLocationFeatureORM.calculation_version == calculation_version(args.features))
            .order_by(BlockLocationFeatureORM.block_key)
        ).all()
        for start in range(0, len(keys), 500):
            batch = select(BlockLocationFeatureORM).where(BlockLocationFeatureORM.id.in_(keys[start : start + 500]))
            for row in db.scalars(batch):
                counts["blocks"] += 1
                payload = decompress_payload(row.payload_gz)
                if not payload:
                    counts["missing_payload"] += 1
                    continue
                before = row.measurements_json or {}
                after = {**before, **extract_measurements(args.features, payload)}
                if after == before:
                    continue
                counts["blocks_changed"] += 1
                for key, value in after.items():
                    old = before.get(key)
                    if value != old:
                        move = f"{(old or {}).get('status', 'missing')} to {value['status']}"
                        changes.setdefault(key, Counter())[move] += 1
                if args.write:
                    row.measurements_json = after
            if args.write:
                db.commit()
            db.expunge_all()
    return {"written": args.write, **counts, "changes": {key: dict(moves) for key, moves in changes.items()}}


def cmd_publish(args: argparse.Namespace) -> dict[str, Any]:
    with SessionLocal() as db:
        result = build_and_publish(db, publish=not args.no_publish)
    measurements = result["summary"]["measurements"]
    return {
        "version_id": result["version_id"],
        "published": result["published"],
        "results": result["results"],
        "measurements": {
            key: {
                "valid_blocks": value["valid_blocks"],
                "national_coverage": value["national_coverage"],
                "national_comparisons_available": value["national_comparisons_available"],
                "towns_meeting_rule": len(value["towns_meeting_rule"]),
            }
            for key, value in measurements.items()
        },
    }


def cmd_refresh(args: argparse.Namespace) -> dict[str, Any]:
    """Re-measure stale/missing blocks, then publish one coherent version."""
    measured = cmd_measure(args)
    if args.no_publish:
        return {"measure": measured}
    return {"measure": measured, "publish": cmd_publish(argparse.Namespace(no_publish=False))}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    load = sub.add_parser("load-registry", help="Load data_pipeline/fixtures/hdb_blocks.json into PostgreSQL")
    load.add_argument("--fixture", default=str(Path(FIXTURES) / "hdb_blocks.json"))
    load.set_defaults(func=cmd_load_registry)

    sub.add_parser("status", help="Show registry and measurement coverage").set_defaults(func=cmd_status)

    for name, func in (("measure", cmd_measure), ("refresh", cmd_refresh)):
        command = sub.add_parser(name)
        command.add_argument("--features", default=",".join(FREE_FEATURE_SETS))
        command.add_argument("--town", help="Limit to one HDB town code, e.g. AMK")
        command.add_argument("--limit", type=int, default=0, help="Maximum blocks per feature set this run")
        command.add_argument(
            "--max-requests", type=int, default=0, help="Stop after this many OneMap (or, for Mapbox, Mapbox) requests"
        )
        command.add_argument("--force", action="store_true", help="Recompute even current results")
        command.add_argument(
            "--max-incomplete-attempts",
            type=int,
            default=0,
            help="Total attempts for a block whose result is incomplete from failed routing "
            "(default: BLOCK_FEATURE_MAX_INCOMPLETE_ATTEMPTS)",
        )
        command.add_argument("--no-publish", action="store_true")
        command.set_defaults(func=func)

    reextract = sub.add_parser("reextract", help="Work out stored measurements again from the saved payloads")
    reextract.add_argument("--features", required=True, help="One feature set, e.g. public_transport")
    reextract.add_argument("--write", action="store_true", help="Save the changes instead of only counting them")
    reextract.set_defaults(func=cmd_reextract)

    publish = sub.add_parser("publish", help="Build and publish a benchmark version from stored measurements")
    publish.add_argument("--no-publish", action="store_true", help="Build for inspection without publishing")
    publish.set_defaults(func=cmd_publish)

    args = parser.parse_args(argv)
    print(json.dumps(args.func(args), indent=2, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
