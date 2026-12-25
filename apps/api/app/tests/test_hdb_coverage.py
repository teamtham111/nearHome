"""Every HDB block a listing can name must reach NearHome's HDB details."""

import json
from pathlib import Path
from typing import Any

import pytest

from app.utils.hdb_address import canonical_hdb_address_key, canonical_hdb_parts
from app.utils.hdb_block_identity import block_key_from_address, block_key_from_parts

FIXTURES = Path(__file__).resolve().parents[4] / "data_pipeline" / "fixtures"


@pytest.fixture(scope="module")
def blocks() -> list[dict[str, Any]]:
    blocks: list[dict[str, Any]] = json.loads((FIXTURES / "hdb_blocks.json").read_text())["blocks"]
    return blocks


@pytest.mark.parametrize(
    ("hdb", "listing"),
    [
        (("216", "BEDOK NTH ST 1"), "216 Bedok North Street 1"),
        (("291", "BT BATOK EAST AVE 6"), "Blk 291 Bukit Batok East Avenue 6"),
        (("50", "C'WEALTH DR"), "50 Commonwealth Drive"),
        (("8", "ST. GEORGE'S LANE"), "8 Saint George's Lane"),
        (("8", "ST. GEORGE'S LANE"), "8 St. George's Lane"),
    ],
)
def test_sale_records_match_the_spelling_used_by_listings(hdb: tuple[str, str], listing: str) -> None:
    assert canonical_hdb_parts(*hdb) == canonical_hdb_address_key(listing)


def test_stored_block_keys_are_stable(blocks: list[dict[str, Any]]) -> None:
    assert [b["block_key"] for b in blocks if block_key_from_parts(b["block"], b["street"]) != b["block_key"]] == []


def test_every_residential_block_is_complete_and_reachable(blocks: list[dict[str, Any]]) -> None:
    homes = [b for b in blocks if b["residential"]]
    assert len(homes) > 10_000
    required = ("town_name", "year_completed", "max_floor_level", "total_dwelling_units", "latitude", "longitude")
    assert [b["block_key"] for b in homes if any(not b.get(field) for field in required)] == []

    unreachable = [
        b["block_key"]
        for b in homes
        # The postal code is tried first, then the spelled-out address.
        if not b.get("postal_code")
        and block_key_from_address(f"{b['onemap_block']} {b['onemap_road_name']}") != b["block_key"]
    ]
    assert unreachable == []
    postal_codes = [b["postal_code"] for b in homes if b.get("postal_code")]
    assert len(postal_codes) == len(set(postal_codes))


def test_every_block_with_sales_is_found_from_the_listing_address(blocks: list[dict[str, Any]]) -> None:
    sold = {
        canonical_hdb_parts(block, street)
        for block, street in {
            (row["block"], row["street"]) for row in json.loads((FIXTURES / "hdb_transactions.json").read_text())
        }
    }
    missed = [
        b["block_key"]
        for b in blocks
        if b["residential"]
        and canonical_hdb_parts(b["block"], b["street"]) in sold
        and canonical_hdb_address_key(f"{b['onemap_block']} {b['onemap_road_name']}") not in sold
    ]
    assert missed == []
