#!/usr/bin/env python3
"""Build every HDB block's position, so the web app can find a block from a listing address.

Re-run this after refreshing the HDB block fixture:

    python data_pipeline/build_hdb_blocks.py
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "data_pipeline" / "fixtures" / "hdb_blocks.json"
OUTPUT = ROOT / "apps" / "web" / "src" / "data" / "hdb-blocks.json"


def build() -> dict[str, Any]:
    blocks: dict[str, dict[str, list[float]]] = {}
    postal: dict[str, str] = {}
    for block in json.loads(SOURCE.read_text())["blocks"]:
        if not block["residential"] or block["latitude"] is None:
            continue
        number, _, street = block["block_key"].partition("|")
        blocks.setdefault(street, {})[number] = [round(block["latitude"], 5), round(block["longitude"], 5)]
        if block.get("postal_code"):
            postal[block["postal_code"]] = block["block_key"]

    return {"blocks": blocks, "postal": postal}


if __name__ == "__main__":
    OUTPUT.write_text(json.dumps(build(), separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"Wrote {OUTPUT.relative_to(ROOT)} ({OUTPUT.stat().st_size / 1e6:.1f} MB)")
