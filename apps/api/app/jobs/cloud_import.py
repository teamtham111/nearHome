"""Export the block registry for the cloud job, and import its results into a local database.

  python -m app.jobs.cloud_import export-registry --store gs://bucket     # reads the local DB registry
  python -m app.jobs.cloud_import import --source ./results-dir           # writes block_location_features

``import`` checks the job's calculation versions and source fingerprints against this checkout's, and refuses
a database other than ``nearhome_pilot`` unless ``--allow-db`` is given. A block's newest record wins.
"""

from __future__ import annotations

import argparse
import gzip
import json
from pathlib import Path
from typing import Any

from sqlalchemy.engine import make_url

from app.db.session import SessionLocal, engine
from app.engines.location_benchmarks.measurements import extract_measurements
from app.jobs.cloud_store import open_store
from app.repositories.block_repository import BlockRepository
from app.services.block_features import (
    _payload_provenance,
    _payload_status,
    calculation_version,
    compress_payload,
    source_fingerprint,
)

PARTS = (
    ("baseline", "driving_baseline"),
    ("route_flexibility", "driving_route_flexibility"),
    ("peak_delay", "driving_peak_delay"),
    ("public_transport", "public_transport"),
)


def cmd_export(args: argparse.Namespace) -> dict[str, Any]:
    with SessionLocal() as db:
        blocks = [b for b in BlockRepository(db).residential_blocks() if b.latitude is not None]
    lines = [
        json.dumps(
            {"block_key": b.block_key, "town_code": b.town_code, "latitude": b.latitude, "longitude": b.longitude}
        )
        for b in blocks
    ]
    open_store(args.store).write("input/registry.jsonl.gz", gzip.compress("\n".join(lines).encode()))
    return {"exported_blocks": len(lines), "towns": len({b.town_code for b in blocks})}


def _load(source: Path) -> dict[str, dict[str, Any]]:
    latest: dict[str, dict[str, Any]] = {}
    for path in sorted((source / "results").rglob("*.jsonl.gz")):
        for line in gzip.decompress(path.read_bytes()).decode().splitlines():
            record = json.loads(line)
            old = latest.get(record["block_key"])
            if old is None or record["computed_at"] >= old["computed_at"]:
                latest[record["block_key"]] = record
    return latest


def cmd_import(args: argparse.Namespace) -> dict[str, Any]:
    database = make_url(str(engine.url)).database
    if database != "nearhome_pilot" and not args.allow_db:
        raise SystemExit(f"Refusing to import into database {database!r}; pass --allow-db to override.")
    source = Path(args.source)
    meta = json.loads((source / "meta" / "versions.json").read_text())
    for feature_set, expected in meta.items():
        here = {
            "calculation_version": calculation_version(feature_set),
            "source_fingerprint": source_fingerprint(feature_set),
        }
        if here != expected:
            raise SystemExit(f"{feature_set}: the job used {expected}, this checkout has {here}; refusing to import.")
    records = _load(source)
    saved = kept = 0
    skipped = 0
    with SessionLocal() as db:
        repo = BlockRepository(db)
        known = {b.block_key for b in repo.residential_blocks()}
        for record in records.values():
            if record["block_key"] not in known:
                skipped += 1
                continue
            for key, feature_set in PARTS:
                payload = record.get(key)
                if not payload:
                    continue
                version = meta[feature_set]["calculation_version"]
                if not args.overwrite and repo.get_feature(record["block_key"], feature_set, version) is not None:
                    kept += 1
                    continue
                repo.save_feature(
                    block_key=record["block_key"],
                    feature_set=feature_set,
                    calculation_version=meta[feature_set]["calculation_version"],
                    source_fingerprint=meta[feature_set]["source_fingerprint"],
                    status=_payload_status(feature_set, payload),
                    origin_latitude=record["latitude"],
                    origin_longitude=record["longitude"],
                    origin_source="hdb_registry_onemap",
                    measurements_json=extract_measurements(feature_set, payload),
                    payload_gz=compress_payload(payload),
                    provenance=_payload_provenance(feature_set, payload),
                    computed_for="backfill",
                )
                saved += 1
        db.commit()
    return {
        "records": len(records),
        "feature_rows_saved": saved,
        "existing_rows_kept": kept,
        "skipped_unknown_blocks": skipped,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    export = sub.add_parser("export-registry")
    export.add_argument("--store", required=True)
    export.set_defaults(func=cmd_export)
    load = sub.add_parser("import")
    load.add_argument("--source", required=True, help="Local copy of the store (contains results/ and meta/)")
    load.add_argument("--allow-db", action="store_true")
    load.add_argument(
        "--overwrite",
        action="store_true",
        help="Replace rows already stored for the same calculation version (default: keep them)",
    )
    load.set_defaults(func=cmd_import)
    args = parser.parse_args(argv)
    print(json.dumps(args.func(args), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
