#!/usr/bin/env python3
"""Build the data behind "Check a place" on the public transport card.

For every bus stop: the major places each bus reaches from there without a
change, and the ride time. For every MRT or LRT station: the train time and
changes to each place. Also every HDB block's position, so the web app can look
these up from a listing address.

Ride times come from the LTA route distance at a fixed average speed, and train
times from NearHome's rail map. Neither includes waiting. Re-run this after
refreshing the LTA, rail or HDB block fixtures:

    python data_pipeline/build_check_a_place.py
"""

from __future__ import annotations

import csv
import heapq
import json
import math
import re
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "data_pipeline" / "fixtures"
OUTPUT = ROOT / "apps" / "web" / "src" / "data" / "check-a-place.json"

BUS_KMH = 17
MAX_RIDE_MINUTES = 75
PLACE_RADIUS_METRES = 400

# Station name -> what people go there for (blank when the name says it all).
PLACES = {
    "Ang Mo Kio": "AMK Hub",
    "Bedok": "Bedok Mall",
    "Bishan": "Junction 8",
    "Boon Lay": "Jurong Point",
    "Bugis": "Bugis Junction",
    "Bukit Batok": "West Mall",
    "Bukit Merah Central": "",
    "Bukit Panjang": "Hillion Mall",
    "Buona Vista": "The Star Vista",
    "Changi Airport": "Jewel",
    "Choa Chu Kang": "Lot One",
    "City Hall": "Raffles City",
    "Clementi": "Clementi Mall",
    "Dhoby Ghaut": "Plaza Singapura",
    "HarbourFront": "VivoCity",
    "Holland Village": "",
    "Hougang": "Hougang Mall",
    "Jurong East": "Jem and Westgate",
    "Marina Bay": "Marina Bay Financial Centre",
    "Novena": "Velocity and Tan Tock Seng Hospital",
    "one-north": "",
    "Orchard": "ION Orchard and Takashimaya",
    "Pasir Ris": "White Sands",
    "Paya Lebar": "Paya Lebar Quarter",
    "Punggol": "Waterway Point",
    "Queenstown": "",
    "Raffles Place": "",
    "Sengkang": "Compass One",
    "Serangoon": "NEX",
    "Tampines": "Tampines Mall",
    "Tanjong Pagar": "",
    "Toa Payoh": "HDB Hub",
    "Woodlands": "Causeway Point",
    "Yishun": "Northpoint City",
}
# Not at a station, so found from its bus interchange instead.
INTERCHANGE_PLACES = {"Bukit Merah Central": "Bt Merah Int"}


def load(name: str) -> Any:
    return json.loads((FIXTURES / name).read_text())


def metres(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    rad = math.pi / 180
    x = (
        math.sin((lat2 - lat1) * rad / 2) ** 2
        + math.cos(lat1 * rad) * math.cos(lat2 * rad) * math.sin((lon2 - lon1) * rad / 2) ** 2
    )
    return 12_742_000 * math.asin(math.sqrt(x))


def bus_number(service_no: str) -> str:
    """7 and 7B follow nearly the same road, so they count as one bus."""
    match = re.match(r"\d+", service_no)
    return match[0] if match else service_no


def peak_interval(service: dict[str, Any] | None) -> int | None:
    bounds = [int(part) for part in re.findall(r"\d+", (service or {}).get("am_peak_freq") or "")]
    return round(sum(bounds) / len(bounds)) or None if bounds else None


def rail_times(stations: list[dict[str, Any]], names: list[str]) -> dict[str, list[list[int] | None]]:
    station_of = {code: station["station_name"] for station in stations for code in station["codes"]}
    edges: dict[str, list[tuple[str, float, int]]] = {}
    with (FIXTURES / "rail" / "rail_edges.csv").open() as handle:
        for row in csv.DictReader(handle):
            a, b = row["from_node"], row["to_node"]
            if a in station_of and b in station_of:
                cost, change = float(row["estimated_minutes"]), int(row["edge_type"] == "transfer")
                edges.setdefault(a, []).append((b, cost, change))
                edges.setdefault(b, []).append((a, cost, change))
    result: dict[str, list[list[int] | None]] = {}
    for station in stations:
        best: dict[str, list[int]] = {}
        seen: set[str] = set()
        queue = [(0.0, 0, code) for code in station["codes"]]
        heapq.heapify(queue)
        while queue:
            minutes, changes, node = heapq.heappop(queue)
            if node in seen:
                continue
            seen.add(node)
            best.setdefault(station_of[node], [round(minutes), changes])
            for neighbour, cost, change in edges.get(node, []):
                heapq.heappush(queue, (minutes + cost, changes + change, neighbour))
        result[station["station_name"]] = [best.get(name) for name in names]
    return result


def build() -> dict[str, Any]:
    stops = {stop["stop_code"]: stop for stop in load("lta_bus_stops.json")}
    stations = [s for s in load("rail/rail_stations.json")["stations"] if s["active"] and s["latitude"] is not None]
    station_by_name = {station["station_name"]: station for station in stations}

    names = list(PLACES)
    positions = []
    for name in names:
        if name in INTERCHANGE_PLACES:
            spot = next(s for s in stops.values() if s["description"] == INTERCHANGE_PLACES[name])
        else:
            spot = station_by_name[name]
        positions.append((spot["latitude"], spot["longitude"]))
    places_at_stop = {
        code: [
            index
            for index, position in enumerate(positions)
            if metres(*position, stop["latitude"], stop["longitude"]) <= PLACE_RADIUS_METRES
        ]
        for code, stop in stops.items()
    }

    intervals = {(s["service_no"], s["direction"]): peak_interval(s) for s in load("lta_bus_services.json")}
    routes: dict[tuple[str, int], list[dict[str, Any]]] = {}
    for row in load("lta_bus_routes.json"):
        routes.setdefault((row["service_no"], row["direction"]), []).append(row)

    # stop -> (place, bus number) -> (ride minutes, minutes between buses at peak)
    rides: dict[str, dict[tuple[int, str], tuple[int, int | None]]] = {}
    for key, route in routes.items():
        route.sort(key=lambda row: row["stop_sequence"])
        for start, board in enumerate(route):
            code = board["bus_stop_code"]
            if code not in stops:
                continue
            reached: set[int] = set()
            for alight in route[start + 1 :]:
                ride = max(1, round((alight["distance_km"] - board["distance_km"]) / BUS_KMH * 60))
                if ride > MAX_RIDE_MINUTES:
                    break
                for place in places_at_stop.get(alight["bus_stop_code"], []):
                    if place in reached:
                        continue
                    reached.add(place)
                    option = (place, bus_number(key[0]))
                    known = rides.setdefault(code, {}).get(option)
                    if known is None or ride < known[0]:
                        rides[code][option] = (ride, intervals.get(key))

    blocks: dict[str, dict[str, list[float]]] = {}
    postal: dict[str, str] = {}
    for block in load("hdb_blocks.json")["blocks"]:
        if not block["residential"] or block["latitude"] is None:
            continue
        number, _, street = block["block_key"].partition("|")
        blocks.setdefault(street, {})[number] = [round(block["latitude"], 5), round(block["longitude"], 5)]
        if block.get("postal_code"):
            postal[block["postal_code"]] = block["block_key"]

    return {
        "places": [
            {"name": name, "known_for": PLACES[name], "at": [round(c, 5) for c in positions[index]]}
            for index, name in enumerate(names)
        ],
        "stops": {
            code: {
                "at": [round(stops[code]["latitude"], 5), round(stops[code]["longitude"], 5)],
                "rides": [[place, number, *rides[code][(place, number)]] for place, number in sorted(rides[code])],
            }
            for code in sorted(rides)
        },
        "stations": {
            station["station_name"]: [round(station["latitude"], 5), round(station["longitude"], 5)]
            for station in stations
        },
        "trains": rail_times(stations, names),
        "blocks": blocks,
        "postal": postal,
    }


if __name__ == "__main__":
    OUTPUT.write_text(json.dumps(build(), separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"Wrote {OUTPUT.relative_to(ROOT)} ({OUTPUT.stat().st_size / 1e6:.1f} MB)")
