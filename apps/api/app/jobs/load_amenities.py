"""Load a build of the nearby amenities data into the database.

    python -m app.jobs.load_amenities amenities.json

The file comes from data_pipeline/build_nearby_amenities.py. The newest build is
served, and the one before it is kept so that deleting the newest row undoes
this. Nothing is stored when the file looks incomplete.
"""

from __future__ import annotations

import gzip
import json
import sys
from pathlib import Path
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.db.session import SessionLocal
from app.models.orm import AmenityDatasetORM

MIN_BLOCKS = 10_000
MIN_OF_KIND = {
    "Clinic": 400,
    "Supermarket": 400,
    "Park": 200,
    "Mall": 100,
    "Polyclinic": 20,
    "Hospital": 15,
    "Primary": 150,
}


def check(data: dict[str, Any], min_blocks: int = MIN_BLOCKS, min_of_kind: dict[str, int] | None = None) -> int:
    """Raise ValueError for a build with missing places or blocks. Returns the number of blocks."""
    blocks = [block for street in data["blocks"].values() for block in street.values()]
    if len(blocks) < min_blocks:
        raise ValueError(f"Only {len(blocks)} blocks")
    kinds = [place["kind"] for place in data["places"]]
    for kind, least in (MIN_OF_KIND if min_of_kind is None else min_of_kind).items():
        if kinds.count(kind) < least:
            raise ValueError(f"Only {kinds.count(kind)} places of kind {kind}")
    last = len(kinds) - 1
    if any(not 0 <= index <= last for block in blocks for _, near in block["near"] for index, _ in near):
        raise ValueError("A block points at a place that is not in the file")
    return len(blocks)


def store(db: Session, data: dict[str, Any], block_count: int) -> int:
    payload = json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode()
    row = AmenityDatasetORM(payload_gz=gzip.compress(payload), place_count=len(data["places"]), block_count=block_count)
    db.add(row)
    db.flush()
    keep = db.scalars(select(AmenityDatasetORM.id).order_by(AmenityDatasetORM.id.desc()).limit(2)).all()
    db.execute(delete(AmenityDatasetORM).where(AmenityDatasetORM.id.not_in(keep)))
    db.commit()
    return row.id


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python -m app.jobs.load_amenities amenities.json")
    built = json.loads(Path(sys.argv[1]).read_text())
    total = check(built)
    with SessionLocal() as session:
        print(f"Stored build {store(session, built, total)}: {len(built['places'])} places, {total} blocks")
