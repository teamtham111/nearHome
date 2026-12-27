#!/usr/bin/env python3
"""Build the data behind "Nearby amenities" on the comparison page.

For every HDB block: the nearest schools, shops, healthcare and parks, and how
many are within a 15-minute walk. Schools come from the MOE fixture. Everything
else, and the paths people walk on, comes from an OpenStreetMap extract of
Singapore (ODbL, so the page must credit OpenStreetMap contributors).

Needs an extract such as Geofabrik's or BBBike's singapore.osm.pbf, plus osmium,
scipy and numpy. Re-run it when refreshing the extract, the MOE schools or the
HDB block fixtures:

    pip install osmium scipy numpy
    python data_pipeline/build_nearby_amenities.py singapore.osm.pbf

With results collected by data_pipeline/collect_google_places.py, clinics and
main-chain supermarkets come from Google instead. That version is loaded into
the database (python -m app.jobs.load_amenities) and must not be committed:

    python data_pipeline/build_nearby_amenities.py singapore.osm.pbf --google places.json --output amenities.json
"""

from __future__ import annotations

import argparse
import json
import math
import re
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any, NamedTuple

import numpy as np
import osmium
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

from google_amenities import merge

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "data_pipeline" / "fixtures"
OUTPUT = ROOT / "apps" / "web" / "src" / "data" / "nearby-amenities.json"

GROUPS = ("schools", "shopping", "healthcare", "parks")  # Same order as AMENITY_GROUPS in the web app.
AMENITY_OF_KIND = {"Clinic": "healthcare", "Supermarket": "shopping"}
NEAREST = 6
WALK_SPEED = 80  # metres a minute
WITHIN_MINUTES = 15
MAX_WALK_METRES = 2_800
# OpenStreetMap misses many void decks and side gates, so a block or place joins every path this close,
# with a little extra distance, instead of only the nearest one.
JOIN_METRES = 90
PARK_JOIN_METRES = 30
JOIN_DETOUR = 1.2
MIN_PARK_SQM = 3_000

KY = 110_574.0
KX = 111_320.0 * math.cos(math.radians(1.35))
NOT_WALKABLE = {
    "motorway", "motorway_link", "trunk_link", "construction", "proposed", "raceway", "busway", "corridor", "platform",
}
# Eastern General isn't open yet, Bright Vision was due to become a nursing home, and West Point isn't on the
# current list of hospitals (checked December 2026).
NOT_A_HOSPITAL = re.compile(r"nursing|veterinary|animal|\bvet\b|testing|dialysis|eastern general|bright vision|west point", re.IGNORECASE)
NOT_A_CLINIC = re.compile(r"dental|dentist|\bvet\b|veterinary|animal|aesthetic|\btcm\b|chinese medic|physio|osteopath|chiropract|nursing", re.IGNORECASE)
NOT_A_PARK = re.compile(r"lawn|playground|\bpcn\b|park connector|dog run|car ?park|domain of the istana", re.IGNORECASE)
SCHOOL_LEVELS = {
    "PRIMARY": "Primary",
    "JUNIOR COLLEGE": "Junior college",
    "CENTRALISED INSTITUTE": "Pre-university",
    "MIXED LEVEL (P1-S4)": "Primary and secondary",
}
KEEP_UPPER = {"CHIJ", "NUS", "(S)"}
KEEP_LOWER = {"OF", "THE", "AND", "FOR"}


class Place(NamedTuple):
    group: str
    name: str
    kind: str
    detail: str
    outline: list[tuple[float, float]]  # one point, or the edge of a park or mall
    centre: tuple[float, float]


def metres(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * KX)


def square_metres(ring: list[tuple[float, float]]) -> float:
    y, x = (np.array(ring) * [KY, KX]).T
    y, x = y - y[0], x - x[0]
    return abs(float(np.dot(x, np.roll(y, 1)) - np.dot(y, np.roll(x, 1)))) / 2


def school_name(raw: str) -> str:
    def word(token: str, first: bool) -> str:
        if token in KEEP_UPPER:
            return token
        if token in KEEP_LOWER and not first:
            return token.lower()
        return re.sub(r"[A-Z]+('S\b)?", lambda m: m[0][0] + m[0][1:].lower(), token)

    return " ".join(word(token, index == 0) for index, token in enumerate(raw.upper().replace("\u2019", "'").split()))


def not_the_place(tags: dict[str, str]) -> bool:
    """A bus stop or taxi stand named after a clinic, or a building that isn't finished."""
    return bool({"highway", "public_transport", "construction"} & tags.keys()) or tags.get("landuse") == "construction"


def classify(tags: dict[str, str]) -> tuple[str, str] | None:
    name = tags["name"]
    if tags.get("shop") == "supermarket":
        return "shopping", "Supermarket"
    if tags.get("shop") == "mall":
        return "shopping", "Mall"
    if not_the_place(tags):
        return None
    if "polyclinic" in name.lower() and ("healthcare" in tags or tags.get("amenity") == "clinic"):
        return "healthcare", "Polyclinic"
    if tags.get("amenity") == "hospital" or tags.get("healthcare") == "hospital":
        return ("healthcare", "Hospital") if "hospital" in name.lower() and not NOT_A_HOSPITAL.search(name) else None
    if tags.get("amenity") in {"clinic", "doctors"}:
        return None if NOT_A_CLINIC.search(name) else ("healthcare", "Clinic")
    if tags.get("leisure") in {"park", "nature_reserve"}:
        return None if NOT_A_PARK.search(name) else ("parks", "Park")
    return None


def read_osm(path: str) -> tuple[list[Place], np.ndarray, csr_matrix]:
    """The places, and the largest connected network of paths as (points in metres, distances)."""
    places: list[Place] = []
    index: dict[int, int] = {}
    points: list[tuple[float, float]] = []
    edges: dict[tuple[int, int], float] = {}
    reader = osmium.FileProcessor(path).with_areas().with_filter(
        osmium.filter.KeyFilter("highway", "shop", "amenity", "leisure", "healthcare")
    )
    for item in reader:
        tags = {tag.k: tag.v for tag in item.tags}
        if item.is_way():
            walkable = tags.get("highway") not in NOT_WALKABLE | {None} and tags.get("foot") != "no"
            if tags.get("access") in {"private", "no"} and tags.get("foot") not in {"yes", "designated"}:
                walkable = False
            nodes = [(n.ref, n.location.lat, n.location.lon) for n in item.nodes if n.location.valid()]
            # The extract also covers Johor and Batam.
            if not walkable or not nodes or not (1.2 < nodes[0][1] < 1.48 and 103.6 < nodes[0][2] < 104.05):
                continue
            previous = None
            for ref, lat, lon in nodes:
                if ref not in index:
                    index[ref] = len(points)
                    points.append((lat * KY, lon * KX))
                here = index[ref]
                if previous is not None and previous != here:
                    key = (min(previous, here), max(previous, here))
                    edges[key] = max(0.1, math.dist(points[previous], points[here]))
                previous = here
            continue
        name = (tags.get("name:en") or tags.get("name") or "").split("(")[0].strip()
        found = classify({**tags, "name": name}) if name else None
        if not found:
            continue
        if item.is_node():
            outline = [(item.location.lat, item.location.lon)]
        elif item.is_area():
            outline = [(n.lat, n.lon) for ring in item.outer_rings() for n in ring]
        else:
            continue
        group, kind = found
        if kind == "Polyclinic":  # "Kallang Polyclinic And Long Term Care"
            name = re.split(r"(?<=polyclinic)\b", name, flags=re.IGNORECASE)[0]
        centre = (sum(p[0] for p in outline) / len(outline), sum(p[1] for p in outline) / len(outline))
        if centre[0] > 1.456 and centre[1] < 103.8:  # Johor Bahru
            continue
        detail = re.sub(r"^\d+[A-Z]?\s+", "", tags.get("addr:street", "").split(",")[0].strip())
        if group == "parks":
            if len(outline) < 3 or (size := square_metres(outline)) < MIN_PARK_SQM:
                continue
            detail = f"about {size / 10_000:.0f} ha" if size >= 10_000 else "under 1 ha"
        elif kind != "Mall":
            outline = [centre]
        places.append(Place(group, {"nex": "NEX", "Hilltop park": "Hilltop Park"}.get(name, name), kind, detail, outline, centre))

    rows, columns = zip(*edges, strict=True)
    size = len(points)
    network = csr_matrix((list(edges.values()), (rows, columns)), (size, size))
    _, labels = connected_components(network, directed=False)
    main = np.flatnonzero(labels == np.bincount(labels).argmax())
    return places, np.array(points)[main], network[main][:, main]


def without_repeats(places: list[Place]) -> list[Place]:
    """The same shop or park is often mapped twice, once as a point and once as a building."""
    kept: dict[tuple[str, str], list[Place]] = {}
    for place in sorted(places, key=lambda p: (-len(p.outline), -len(p.detail))):
        same = kept.setdefault((place.group, place.name.casefold()), [])
        limit = 300 if place.group == "parks" or place.kind in {"Hospital", "Polyclinic"} else 80
        if all(metres(place.centre, other.centre) > limit for other in same):
            same.append(place)
    return [place for group in kept.values() for place in group]


_graph: csr_matrix
_blocks: np.ndarray


def _start(graph: csr_matrix, blocks: np.ndarray) -> None:
    global _graph, _blocks
    _graph, _blocks = graph, blocks


def _walks(sources: np.ndarray) -> np.ndarray:
    return dijkstra(_graph, directed=True, indices=sources, limit=MAX_WALK_METRES)[:, _blocks].astype(np.float32)


def walking_metres(points: np.ndarray, network: csr_matrix, homes: list[tuple[float, float]], places: list[Place]) -> np.ndarray:
    """Metres from every place to every block. Blocks and places are one-way ends, so no route cuts through one."""
    tree = cKDTree(points)
    paths, both = len(points), (network + network.T).tocoo()
    rows, columns, costs = [both.row], [both.col], [both.data]

    def join(node: int, position: tuple[float, float], reach: float, outward: bool) -> None:
        spot = np.array([position[0] * KY, position[1] * KX])
        near = np.array(tree.query_ball_point(spot, reach) or [tree.query(spot)[1]])
        ends = np.full(len(near), node)
        rows.append(ends if outward else near)
        columns.append(near if outward else ends)
        costs.append(np.maximum(0.1, np.hypot(*(points[near] - spot).T) * JOIN_DETOUR))

    for offset, home in enumerate(homes):
        join(paths + offset, home, JOIN_METRES, outward=False)
    first = paths + len(homes)
    for offset, place in enumerate(places):
        reach = PARK_JOIN_METRES if place.group == "parks" else JOIN_METRES
        for position in place.outline[::3] if len(place.outline) > 1 else place.outline:
            join(first + offset, position, reach, outward=True)

    size = first + len(places)
    table = np.concatenate(rows), np.concatenate(columns), np.concatenate(costs)
    # A park's edge can join the same path twice: keep the shortest, since csr_matrix would add them up.
    order = np.lexsort((table[2], table[1], table[0]))
    row, column, cost = (part[order] for part in table)
    keep = np.ones(len(row), bool)
    keep[1:] = (row[1:] != row[:-1]) | (column[1:] != column[:-1])
    graph = csr_matrix((cost[keep], (row[keep], column[keep])), (size, size))
    batches = np.array_split(np.arange(first, size), max(1, len(places) // 20))
    with ProcessPoolExecutor(initializer=_start, initargs=(graph, np.arange(paths, first))) as pool:
        return np.vstack(list(pool.map(_walks, batches)))


def build(extract: str, google: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    places, points, network = read_osm(extract)
    places = without_repeats(places)
    if google is not None:
        places, changes = merge(
            places, google, lambda p: Place(AMENITY_OF_KIND[p.kind], p.name, p.kind, p.detail, [p.centre], p.centre)
        )
        for what, names in changes.items():
            print(f"{what} ({len(names)}): {', '.join(sorted(names)[:400])}")
    for school in json.loads((FIXTURES / "moe_schools.json").read_text()):
        level = school["level"]
        kind = SCHOOL_LEVELS.get(level) or ("Secondary" if level.startswith("SECONDARY") else "Secondary and junior college")
        spot = (school["latitude"], school["longitude"])
        places.append(Place("schools", school_name(school["school_name"]), kind, "", [spot], spot))

    homes = [
        block
        for block in json.loads((FIXTURES / "hdb_blocks.json").read_text())["blocks"]
        if block["residential"] and block["latitude"] is not None
    ]
    walks = walking_metres(points, network, [(b["latitude"], b["longitude"]) for b in homes], places)

    used: dict[int, int] = {}
    blocks: dict[str, dict[str, Any]] = {}
    postal: dict[str, str] = {}
    members = [np.array([i for i, place in enumerate(places) if place.group == group]) for group in GROUPS]
    for column, home in enumerate(homes):
        near = []
        for group in members:
            reach = walks[group, column]
            rounded = np.maximum(10, np.round(reach[np.isfinite(reach)] / 10) * 10)
            order = np.argsort(rounded, kind="stable")[:NEAREST]
            closest = group[np.isfinite(reach)][order]
            near.append([
                int((np.round(rounded / WALK_SPEED) <= WITHIN_MINUTES).sum()),
                [[used.setdefault(int(p), len(used)), int(m)] for p, m in zip(closest, rounded[order], strict=True)],
            ])
        number, _, street = home["block_key"].partition("|")
        at = [round(home["latitude"], 5), round(home["longitude"], 5)]
        blocks.setdefault(street, {})[number] = {"at": at, "near": near}
        if home.get("postal_code"):
            postal[home["postal_code"]] = home["block_key"]
    # Trips by bus or car look at every place, not only the nearest few to a block.
    for index in np.flatnonzero(np.isfinite(walks).any(axis=1)):
        used.setdefault(int(index), len(used))
    listed = [places[index] for index in used]
    return {
        "places": [
            {"name": p.name, "kind": p.kind, "detail": p.detail, "at": [round(c, 5) for c in p.centre]} for p in listed
        ],
        "blocks": blocks,
        "postal": postal,
        "sources": ["OpenStreetMap", *(["Google Maps"] if google is not None else [])],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build the nearby amenities data")
    parser.add_argument("extract", help="singapore.osm.pbf")
    parser.add_argument("--google", type=Path, help="places.json from collect_google_places.py")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    options = parser.parse_args()
    if options.google and options.output.resolve() == OUTPUT:
        parser.error("Google data must not go into the repository: give another --output.")
    built = build(options.extract, json.loads(options.google.read_text()) if options.google else None)
    options.output.write_text(json.dumps(built, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"Wrote {options.output} ({options.output.stat().st_size / 1e6:.1f} MB)")
