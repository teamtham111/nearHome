"""Baseline for blocks no OneMap route validates, using Google Routes (non-traffic) under a hard request cap.

Runs the normal baseline logic with a capped Google provider in place of OneMap, then (if an entry validates)
OSRM route flexibility and Mapbox peak delay for the block. Results replace those blocks' records in a
``revalidate_baseline`` output directory; provider is stored as ``GOOGLE_ROUTES``.

    python -m app.jobs.google_baseline_fallback --dir DIR --blocks "443A|FAJAR ROAD:BP,..." --cap 250 --confirm-google
"""

from __future__ import annotations

import argparse
import gzip
import json
import sys
import threading
from pathlib import Path
from typing import Any

from app.adapters.routing.base import RouteResult, RoutingProviderError
from app.adapters.routing.google import GoogleRoutingProvider
from app.adapters.routing.mapbox import MapboxTrafficClient
from app.adapters.routing.osrm import OsrmRoutingProvider
from app.adapters.routing.request_counter import MonthlyRequestCounter
from app.jobs.cloud_measure import measure_block
from app.jobs.revalidate_baseline import load_latest


class GoogleCapReached(RoutingProviderError):
    pass


class CappedGoogleBaseline:
    """Duck-typed routing provider: baseline (traffic-unaware) Google driving routes, hard-capped per request."""

    provider_name = "GOOGLE_ROUTES"

    def __init__(self, cap: int) -> None:
        self.cap = cap
        self.request_count = 0
        self._lock = threading.Lock()
        self._google = GoogleRoutingProvider()

    def get_baseline_driving_route(self, origin: tuple[float, float], destination: tuple[float, float]) -> RouteResult:
        with self._lock:
            if self.request_count >= self.cap:
                raise GoogleCapReached("Google request cap reached", self.provider_name)
            self.request_count += 1
        routes = self._google._compute_routes(
            origin, destination, "DRIVE", None, alternatives=False, traffic_aware=False
        )
        return self._google._route_to_result(routes[0], "DRIVE", None, False, is_alternative=False)

    def close(self) -> None:
        self._google.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dir", required=True)
    parser.add_argument("--blocks", required=True, help="comma list of block_key:town_code")
    parser.add_argument("--cap", type=int, default=250)
    parser.add_argument("--mapbox-cap", type=int, default=40)
    parser.add_argument("--confirm-google", action="store_true", help="required: this sends Google Routes requests")
    args = parser.parse_args()
    if not args.confirm_google:
        raise SystemExit("Refusing to call Google without --confirm-google")
    out = Path(args.dir)
    latest = load_latest(out)
    wanted = [tuple(item.rsplit(":", 1)) for item in args.blocks.split(",")]
    google = CappedGoogleBaseline(args.cap)
    osrm = OsrmRoutingProvider()
    if not osrm.is_up():
        raise SystemExit("OSRM is not reachable")
    mapbox = MapboxTrafficClient(counter=MonthlyRequestCounter(out / "mapbox-counter-google.json", args.mapbox_cap))
    report: list[dict[str, Any]] = []
    try:
        for key in wanted:
            prior = latest[key]
            before = google.request_count
            record = measure_block(
                {
                    "block_key": prior["block_key"],
                    "town_code": prior["town_code"],
                    "latitude": prior["latitude"],
                    "longitude": prior["longitude"],
                },
                google,
                osrm,
                mapbox,
                prior,
            )
            component = record["baseline"]["components"][0]
            validated = component["status"] == "calculated"
            report.append(
                {
                    "block": key[0],
                    "google_requests": google.request_count - before,
                    "validated": validated,
                    "minutes": (component.get("value") or {}).get("baseline_duration_minutes"),
                    "road": (component.get("value") or {}).get("selected_major_road"),
                    "rejection": (component.get("value") or {}).get("rejection_summary", {}).get("rejection_reasons"),
                    "errors": record["errors"],
                }
            )
            print(json.dumps(report[-1]), file=sys.stderr, flush=True)
            if validated:
                latest[key] = record
    finally:
        google.close()
        osrm.close()
        mapbox.close()
    path = out / "results" / "ALL" / "revalidated.jsonl.gz"
    path.write_bytes(gzip.compress("\n".join(json.dumps(r, default=str) for r in latest.values()).encode()))
    print(
        json.dumps({"google_requests": google.request_count, "mapbox_requests": mapbox.request_count}), file=sys.stderr
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
