#!/usr/bin/env python3
"""Build the data behind the maps on the comparison page.

Writes ``apps/web/src/data/map-network.json``: bus services with the road line
between each pair of stops, the rail graph, the driving network, and every HDB
block's outline and height. The web server works out each flat's maps from it,
so opening a comparison makes no provider call. Also writes
``mrt-diagram.json``, the layout of the train map.

Big tables are stored as text, one row per line, so the file stays small and
quick to load. Lines on the map use Google's encoded polyline format at five
decimals; its characters never include a space, comma or line break.

Block outlines come from the map tiles made by ``build_map_tiles.py``
(OpenStreetMap, so the page must credit its contributors). Re-run this after
refreshing the LTA, rail, HDB block or drive graph fixtures, or the tiles:

    pip install networkx shapely mapbox-vector-tile
    python data_pipeline/build_comparison_maps.py
    node apps/web/scripts/rank-bus-areas.mjs   # ranks the bus trips worked out from it
"""

from __future__ import annotations

import csv
import json
import math
import re
from pathlib import Path
from typing import Any

import mapbox_vector_tile
import networkx as nx
import shapely
from shapely.geometry import Point, shape

from mrt_diagram import COLORS, build_diagram

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "data_pipeline" / "fixtures"
TILES = ROOT / "apps" / "web" / "public" / "map-tiles"
DATA = ROOT / "apps" / "web" / "src" / "data"

Coordinate = tuple[float, float]  # longitude, latitude

METRES_PER_DEGREE = 111_195
SQUASH = math.cos(math.radians(1.35))
TILE_ZOOM = 14
TILE_EXTENT = 4096
# A block's address point is inside its building, or a few metres outside it.
MAX_BLOCK_TO_BUILDING_METRES = 25
SIMPLIFY_METRES = 4

# Free-flow speeds in km/h, plus a pause at every junction. There is no traffic in these estimates.
SPEEDS = {
    "motorway": 80, "motorway_link": 45, "trunk": 60, "trunk_link": 40, "primary": 45, "primary_link": 35,
    "secondary": 40, "tertiary": 35, "residential": 25, "living_street": 15, "service": 12,
}  # fmt: skip
DEFAULT_SPEED = 25
JUNCTION_SECONDS = 6

# Hours in each of LTA's frequency periods, to average a bus's interval over the day.
PERIOD_HOURS = {"am_peak_freq": 2, "am_offpeak_freq": 8.5, "pm_peak_freq": 2, "pm_offpeak_freq": 4}


def load(name: str) -> Any:
    return json.loads((FIXTURES / name).read_text())


def metres(a: Coordinate, b: Coordinate) -> float:
    return METRES_PER_DEGREE * math.hypot((a[0] - b[0]) * SQUASH, a[1] - b[1])


def encode(points: list[Coordinate]) -> str:
    out: list[str] = []
    last = (0, 0)
    for lon, lat in points:
        now = (round(lat * 1e5), round(lon * 1e5))
        for value, before in zip(now, last, strict=True):
            delta = value - before
            delta = ~(delta << 1) if delta < 0 else delta << 1
            while delta >= 0x20:
                out.append(chr((0x20 | (delta & 0x1F)) + 63))
                delta >>= 5
            out.append(chr(delta + 63))
        last = now
    return "".join(out)


def simplify(points: list[Coordinate]) -> list[Coordinate]:
    if len(points) < 3:
        return points
    return list(shapely.LineString(points).simplify(SIMPLIFY_METRES / METRES_PER_DEGREE).coords)


# ---------------------------------------------------------------- roads


class Roads:
    """The drive graph, for following roads between bus stops and for driving times."""

    CELL = 500  # cells per degree, about 220 m

    def __init__(self) -> None:
        graph = nx.read_graphml(FIXTURES / "singapore-drive.graphml")
        self.at = {node: (float(d["x"]), float(d["y"])) for node, d in graph.nodes(data=True)}
        self.grid: dict[tuple[int, int], list[str]] = {}
        for node, (x, y) in self.at.items():
            self.grid.setdefault((int(x * self.CELL), int(y * self.CELL)), []).append(node)
        self.directed = nx.DiGraph()
        self.either_way = nx.Graph()  # bus lanes and contraflow are missing, so buses may use a road both ways
        self.on_street: set[str] = set()
        for start, end, d in graph.edges(data=True):
            length = float(d["length"])
            kind = d.get("highway", "").strip("[]'").split("'")[0]
            seconds = length / (SPEEDS.get(kind, DEFAULT_SPEED) / 3.6) + JUNCTION_SECONDS
            if not kind.startswith(("motorway", "trunk")):
                self.on_street |= {start, end}
            line = self._line(d.get("geometry"), start, end)
            if not self.directed.has_edge(start, end) or self.directed[start][end]["seconds"] > seconds:
                self.directed.add_edge(start, end, seconds=seconds, line=line)
            if not self.either_way.has_edge(start, end) or self.either_way[start][end]["length"] > length:
                self.either_way.add_edge(start, end, length=length, line=line, start=start)

    def _line(self, geometry: str | None, start: str, end: str) -> list[Coordinate]:
        if not geometry:
            return [self.at[start], self.at[end]]
        pairs = geometry[geometry.index("(") + 1 : -1].split(", ")
        return [(float(x), float(y)) for x, y in (pair.split() for pair in pairs)]

    def nearest(self, point: Coordinate) -> str | None:
        column, row = int(point[0] * self.CELL), int(point[1] * self.CELL)
        near = [n for i in (-1, 0, 1) for j in (-1, 0, 1) for n in self.grid.get((column + i, row + j), [])]
        return min(near, key=lambda n: metres(self.at[n], point), default=None)

    def follow(self, a: Coordinate, b: Coordinate, distance: float) -> list[Coordinate]:
        """The road from one bus stop to the next, or a straight line when no road fits LTA's distance."""
        start, end = self.nearest(a), self.nearest(b)
        if start is None or end is None:
            return [a, b]
        distance = max(distance, metres(a, b))
        try:
            _, path = nx.single_source_dijkstra(
                self.either_way, start, end, cutoff=distance * 1.6 + 300, weight="length"
            )
        except (nx.NetworkXNoPath, nx.NodeNotFound):
            return [a, b]
        line = [self.at[path[0]]]
        for u, v in zip(path, path[1:], strict=False):
            edge = self.either_way[u][v]
            line += (edge["line"] if edge["start"] == u else edge["line"][::-1])[1:]
        return line

    def tables(self) -> dict[str, str]:
        """Junctions as one line, and one row per road: from, to, seconds, back seconds and its bends."""
        order = sorted(self.at, key=lambda n: (int(self.at[n][0] * 200), self.at[n][1]))
        index = {node: i for i, node in enumerate(order)}
        rows = []
        for u, v, d in self.directed.edges(data=True):
            back = self.directed[v][u] if self.directed.has_edge(v, u) else None
            same = back is not None and simplify(back["line"][::-1]) == simplify(d["line"])
            if same and index[u] > index[v]:
                continue  # stored once, with the other direction
            bends = simplify(d["line"])[1:-1]
            rows.append(
                f"{index[u]} {index[v]} {round(d['seconds'])} {round(back['seconds']) if same else ''} {encode(bends)}"
            )
        return {
            "junctions": encode([self.at[n] for n in order]),
            "streets": "".join("1" if n in self.on_street else "0" for n in order),
            "roads": "\n".join(rows),
        }


# ---------------------------------------------------------------- buses


def interval_range(raw: str | None) -> list[int]:
    return [value for value in (int(part) for part in re.findall(r"\d+", raw or "")) if value]


def day_interval(service: dict[str, Any]) -> tuple[int, bool] | None:
    """The average minutes between buses over the day, and whether some periods have no bus."""
    known = {
        period: (hours, sum(bounds) / len(bounds))
        for period, hours in PERIOD_HOURS.items()
        if (bounds := interval_range(service.get(period)))
    }
    if not known:
        return None
    hours = sum(h for h, _ in known.values())
    return round(hours / sum(h / every for h, every in known.values())), len(known) < len(PERIOD_HOURS)


def bus_tables(roads: Roads) -> dict[str, str]:
    stops = {s["stop_code"]: s for s in load("lta_bus_stops.json")}
    at = {code: (s["longitude"], s["latitude"]) for code, s in stops.items()}
    info = {(s["service_no"], s["direction"]): s for s in load("lta_bus_services.json")}
    routes: dict[tuple[str, int], list[dict[str, Any]]] = {}
    for row in load("lta_bus_routes.json"):
        routes.setdefault((row["service_no"], row["direction"]), []).append(row)

    services, hops = [], {}
    for (number, direction), route in sorted(routes.items()):
        route.sort(key=lambda row: row["stop_sequence"])
        service = info.get((number, direction), {})
        peak = interval_range(service.get("am_peak_freq"))
        day = day_interval(service)
        ride = [
            f"{row['bus_stop_code']}:{'' if row['distance_km'] is None else round(row['distance_km'] * 10)}"
            for row in route
        ]
        services.append(
            " ".join(
                [
                    number,
                    str(direction),
                    f"{peak[0]}-{peak[-1]}" if peak else "",
                    f"{day[0]}{'*' if day[1] else ''}" if day else "",
                    ",".join(ride),
                ]
            )
        )
        placed = [row for row in route if row["bus_stop_code"] in at]
        for a, b in zip(placed, placed[1:], strict=False):
            pair = (a["bus_stop_code"], b["bus_stop_code"])
            if pair not in hops and pair[0] != pair[1]:
                distance = max(0.0, (b["distance_km"] or 0) - (a["distance_km"] or 0)) * 1000
                hops[pair] = encode(simplify(roads.follow(at[pair[0]], at[pair[1]], distance)))
    return {
        "stops": "\n".join(
            f"{code} {encode([at[code]])} {s['road_name']}|{s['description']}" for code, s in sorted(stops.items())
        ),
        "services": "\n".join(services),
        "hops": "\n".join(f"{a} {b} {line}" for (a, b), line in sorted(hops.items())),
    }


# ---------------------------------------------------------------- trains


def rail_tables() -> dict[str, str]:
    stations = [s for s in load("rail/rail_stations.json")["stations"] if s["active"] and s["latitude"] is not None]
    known = {code for s in stations for code in s["codes"]}
    with (FIXTURES / "rail" / "rail_edges.csv").open() as handle:
        edges = [
            f"{row['from_node']} {row['to_node']} {row['estimated_minutes']} {int(row['edge_type'] == 'transfer')}"
            for row in csv.DictReader(handle)
            if row["from_node"] in known and row["to_node"] in known
        ]
    return {
        "stations": "\n".join(
            f"{','.join(s['codes'])} {encode([(s['longitude'], s['latitude'])])} {s['station_name']}" for s in stations
        ),
        "tracks": "\n".join(edges),
    }


# ---------------------------------------------------------------- HDB blocks


def buildings() -> list[shapely.Polygon]:
    """Every building outline in the street-level tiles, in degrees."""
    count = 2**TILE_ZOOM
    found = []
    for path in sorted((TILES / str(TILE_ZOOM)).glob("*/*.pbf")):
        column, row = int(path.parent.name), int(path.stem)

        def degrees(points: Any, column: int = column, row: int = row) -> list[Coordinate]:
            return [
                (
                    (column + x / TILE_EXTENT) / count * 360 - 180,
                    math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (row + y / TILE_EXTENT) / count)))),
                )
                for x, y in points
            ]

        tile = mapbox_vector_tile.decode(path.read_bytes(), default_options={"y_coord_down": True})
        for feature in tile.get("building", {}).get("features", []):
            geometry = shape(feature["geometry"])
            for part in getattr(geometry, "geoms", [geometry]):
                # Tiles overlap at their edges: a building belongs to the tile that holds its middle.
                middle = part.representative_point()
                if not (0 <= middle.x < TILE_EXTENT and 0 <= middle.y < TILE_EXTENT):
                    continue
                outline = shapely.transform(part if part.is_valid else part.buffer(0), degrees)
                if outline.geom_type == "Polygon":
                    found.append(outline)
    return found


def block_tables() -> dict[str, str]:
    outlines = buildings()
    tree = shapely.STRtree(outlines)
    homes: dict[int, list[dict[str, Any]]] = {}
    missing = 0
    for block in load("hdb_blocks.json")["blocks"]:
        if not block["residential"] or block["latitude"] is None:
            continue
        point = Point(block["longitude"], block["latitude"])
        nearest = int(tree.nearest(point))
        if outlines[nearest].distance(point) * METRES_PER_DEGREE < MAX_BLOCK_TO_BUILDING_METRES:
            homes.setdefault(nearest, []).append(block)
        else:
            missing += 1
    print(f"{sum(map(len, homes.values()))} blocks have an outline, {missing} do not")
    rows = []
    for index, blocks in sorted(homes.items()):
        floors = max(block["max_floor_level"] or 0 for block in blocks)
        rings = [outlines[index].exterior, *outlines[index].interiors]
        outline = ",".join(encode(list(ring.coords)[:-1]) for ring in rings)
        rows.append(f"{floors} {outline} {';'.join(block['block_key'] for block in blocks)}")
    return {"outlines": "\n".join(rows)}


def write(name: str, data: Any) -> None:
    path = DATA / name
    path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"Wrote {path.relative_to(ROOT)} ({path.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    roads = Roads()
    write("map-network.json", {**bus_tables(roads), **rail_tables(), **roads.tables(), **block_tables()})
    stations, segments = build_diagram()
    write("mrt-diagram.json", {"colors": COLORS, "stations": stations, "segments": segments})
