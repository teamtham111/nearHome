#!/usr/bin/env python3
"""Build the street map tiles behind the maps on the comparison page.

Reads an OpenStreetMap extract that covers Singapore and writes vector tiles
for zoom 9 to 14 to ``apps/web/public/map-tiles/<z>/<x>/<y>.pbf``, plus the
list of tiles that exist to ``apps/web/src/data/map-tiles.json``. All-sea tiles
are left out. OpenStreetMap is under the ODbL, so the page must credit its
contributors. Run ``build_comparison_maps.py`` afterwards, which takes the
block outlines from these tiles:

    pip install osmium shapely numpy mapbox-vector-tile
    python data_pipeline/build_map_tiles.py singapore.osm.pbf
"""

from __future__ import annotations

import json
import math
import shutil
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import osmium
import shapely
from mapbox_vector_tile import encode
from shapely import STRtree, wkb
from shapely.geometry import LineString, Point, box
from shapely.ops import linemerge, polygonize, unary_union

ROOT = Path(__file__).resolve().parents[1]
TILES = ROOT / "apps" / "web" / "public" / "map-tiles"
MANIFEST = ROOT / "apps" / "web" / "src" / "data" / "map-tiles.json"

HALF_WORLD = 20037508.342789244
WEST, SOUTH, EAST, NORTH = 103.585, 1.15, 104.10, 1.482
JOHOR_EAST = 104.0062  # Land east of this is Malaysia's.
ZOOMS = range(9, 15)
EXTENT = 4096
# Road classes: m motorway or trunk, ml its slip roads, p primary, s secondary,
# t tertiary, r residential, v service road.
ROAD_CLASS = {
    "motorway": "m", "trunk": "m", "motorway_link": "ml", "trunk_link": "ml",
    "primary": "p", "primary_link": "p", "secondary": "s", "secondary_link": "s",
    "tertiary": "t", "tertiary_link": "t", "residential": "r", "unclassified": "r",
    "living_street": "r", "busway": "r", "service": "v",
}  # fmt: skip
ROADS_AT = {
    9: {"m"},
    10: {"m"},
    11: {"m", "p"},
    12: {"m", "ml", "p", "s", "t"},
    13: {"m", "ml", "p", "s", "t", "r"},
    14: set(ROAD_CLASS.values()),
}


def to_mercator(points: np.ndarray) -> np.ndarray:
    north = np.log(np.tan((90 + points[:, 1]) * math.pi / 360))
    return np.column_stack([points[:, 0] * HALF_WORLD / 180, north * HALF_WORLD / math.pi])


BOUNDS = shapely.transform(box(WEST, SOUTH, EAST, NORTH), to_mercator)


class Reader(osmium.SimpleHandler):
    """Collects the shapes the map draws, in Web Mercator metres."""

    def __init__(self) -> None:
        super().__init__()
        self.factory = osmium.geom.WKBFactory()
        self.coast: list[Any] = []
        self.roads: list[tuple[Any, str, str]] = []
        self.rail: list[Any] = []
        self.water: list[Any] = []
        self.parks: list[Any] = []
        self.buildings: list[tuple[Any, str, str]] = []

    def way(self, way: Any) -> None:
        tags = way.tags
        coast = tags.get("natural") == "coastline"
        road = ROAD_CLASS.get(tags.get("highway"))
        rail = tags.get("railway") in ("subway", "light_rail")
        if not (coast or road or rail) or tags.get("area") == "yes":
            return
        try:
            line = shapely.transform(wkb.loads(self.factory.create_linestring(way), hex=True), to_mercator)
        except (RuntimeError, shapely.errors.ShapelyError):
            return  # Cut off at the edge of the extract.
        if coast:
            self.coast.append(line)
        elif road:
            if road != "v" or tags.get("service") not in ("parking_aisle", "drive-through"):
                self.roads.append((line, road, tags.get("name") or ""))
        elif tags.get("service") is None:
            self.rail.append(line)

    def area(self, area: Any) -> None:
        tags = area.tags
        water = tags.get("natural") == "water" or tags.get("landuse") == "reservoir"
        park = (
            tags.get("landuse") in ("forest", "grass", "recreation_ground")
            or tags.get("natural") == "wood"
            or tags.get("leisure") in ("park", "nature_reserve", "golf_course", "garden")
        )
        building = tags.get("building") not in (None, "no")
        if not (water or park or building):
            return
        try:
            shape = shapely.transform(wkb.loads(self.factory.create_multipolygon(area), hex=True), to_mercator)
        except (RuntimeError, shapely.errors.ShapelyError):
            return
        if not shape.is_valid:
            shape = shape.buffer(0)
        if building:
            self.buildings.append((shape, tags.get("addr:housenumber") or "", tags.get("name") or ""))
        elif shape.area > 400:
            (self.water if water else self.parks).append(shape)


def land_from(coast: list[Any]) -> Any:
    """Singapore's land: the cells between coastlines that lie to the left of them, as OpenStreetMap draws land."""
    lines = [line.intersection(BOUNDS) for line in coast if line.intersects(BOUNDS)]
    cells = list(polygonize(unary_union([*lines, BOUNDS.exterior])))
    index = STRtree(cells)
    votes = [0.0] * len(cells)
    for line in coast:
        points = list(line.coords)
        for (ax, ay), (bx, by) in zip(points, points[1:], strict=False):
            length = math.hypot(bx - ax, by - ay)
            if length < 0.1:
                continue
            for side in (1, -1):
                beside = Point(
                    (ax + bx) / 2 - side * (by - ay) / length * 0.5,
                    (ay + by) / 2 + side * (bx - ax) / length * 0.5,
                )
                for cell in index.query(beside):
                    if cells[cell].contains(beside):
                        votes[cell] += side * length
    east = JOHOR_EAST * HALF_WORLD / 180
    return unary_union([cell for cell, vote in zip(cells, votes, strict=True) if vote > 0 and cell.centroid.x < east])


def polygons(shapes: list[Any]) -> list[Any]:
    """The separate polygons of these shapes, cut to the map's bounds."""
    cut = [shape.intersection(BOUNDS) for shape in shapes]
    parts = [part for shape in cut for part in getattr(shape, "geoms", [shape])]
    return [part for part in parts if part.geom_type == "Polygon" and part.area > 0]


class Layers:
    def __init__(self, reader: Reader) -> None:
        land = land_from(reader.coast)
        near = land.buffer(150)
        shapely.prepare(near)
        self.items: dict[str, list[Any]] = {
            "land": polygons([land]),
            "park": polygons(reader.parks),
            "water": polygons(reader.water),
            "road": [road for road in reader.roads if near.intersects(road[0])],
            "rail": [line for line in reader.rail if near.intersects(line)],
            "building": [item for item in reader.buildings if near.intersects(item[0])],
        }
        self.index = {
            name: STRtree([item[0] if isinstance(item, tuple) else item for item in items])
            for name, items in self.items.items()
        }

    def inside(self, name: str, clip: Any) -> list[Any]:
        found = self.index[name].query(clip, predicate="intersects")
        return [self.items[name][at] for at in sorted(found)]

    def tile(self, z: int, x: int, y: int) -> bytes:
        size = 2 * HALF_WORLD / 2**z
        left, top = -HALF_WORLD + x * size, HALF_WORLD - y * size
        bounds = (left, top - size, left + size, top)
        edge = size / 32
        clip = box(bounds[0] - edge, bounds[1] - edge, bounds[2] + edge, bounds[3] + edge)
        detail = size / EXTENT * (1.5 if z < 14 else 0.7)
        smallest = (size / EXTENT * 12) ** 2
        layers: list[dict[str, Any]] = []

        def add(name: str, features: list[tuple[Any, dict[str, str]]]) -> None:
            kept = [{"geometry": shape, "properties": facts} for shape, facts in features if not shape.is_empty]
            if kept:
                layers.append({"name": name, "features": kept})

        def drawn(shape: Any) -> Any:
            return shape.simplify(detail).intersection(clip)

        def merged(lines: list[Any]) -> Any:
            line = unary_union(lines)
            line = drawn(linemerge(line) if line.geom_type == "MultiLineString" else line)
            return line if "Line" in line.geom_type else LineString()

        for name in ("land", "park", "water"):
            least = 0 if name == "land" else smallest
            add(name, [(drawn(shape), {}) for shape in self.inside(name, clip) if shape.area > least])
        roads: defaultdict[tuple[str, str], list[Any]] = defaultdict(list)
        for line, kind, street in self.inside("road", clip):
            if kind in ROADS_AT[z]:
                roads[kind, street if z >= 12 else ""].append(line)
        add("road", [(merged(lines), {"k": kind, **({"n": street} if street else {})}) for (kind, street), lines in roads.items()])
        rail = self.inside("rail", clip) if z >= 11 else []
        if rail:
            add("rail", [(merged(rail), {})])
        if z == 14:
            buildings = self.inside("building", clip)
            add("building", [(drawn(shape), {}) for shape, _, _ in buildings if shape.area > 25])
            here = box(*bounds)
            labels = [(shape.representative_point(), number or name) for shape, number, name in buildings if number or name]
            add("num", [(point, {"h": label}) for point, label in labels if here.covers(point)])
        return encode(layers, default_options={"quantize_bounds": bounds, "extents": EXTENT}) if layers else b""


def tile_at(lon: float, lat: float, z: int) -> tuple[int, int]:
    count = 2**z
    down = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2
    return int((lon + 180) / 360 * count), int(down * count)


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit("Usage: python data_pipeline/build_map_tiles.py singapore.osm.pbf")
    reader = Reader()
    reader.apply_file(sys.argv[1], locations=True)
    layers = Layers(reader)
    tiles: dict[str, bytes] = {}
    for z in ZOOMS:
        (left, top), (right, bottom) = tile_at(WEST, NORTH, z), tile_at(EAST, SOUTH, z)
        for x in range(left, right + 1):
            for y in range(top, bottom + 1):
                tile = layers.tile(z, x, y)
                if tile:
                    tiles[f"{z}/{x}/{y}"] = tile
    if not tiles:
        sys.exit("The extract has no Singapore coastline, so there is nothing to draw.")
    shutil.rmtree(TILES, ignore_errors=True)
    for name, tile in tiles.items():
        path = TILES / f"{name}.pbf"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(tile)
    MANIFEST.write_text(json.dumps(sorted(tiles), separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(tiles)} tiles, {sum(map(len, tiles.values())) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
