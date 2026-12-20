"""Cloud Run Job: baseline, route flexibility and peak delay for every block, with no database.

Input  ``input/registry.jsonl.gz`` in the store (made by ``cloud_import export-registry``).
Output ``results/<town>/<task>-<n>.jsonl.gz`` chunks, one JSON record per block; ``meta/`` holds the
calculation versions, source fingerprints and each task's Mapbox request count.

Set MODE=public_transport for the Public Transport run: OneMap only (no OSRM, no Mapbox), every path under
RUN_PREFIX (default ``pt``), a shared feeder-journey cache persisted under ``<prefix>/cache/``, and a hard
ONEMAP_TASK_CAP on OneMap requests per task. The registry is still read from ``input/``.

Environment: STORE (``gs://bucket`` or a directory), CLOUD_RUN_TASK_INDEX / CLOUD_RUN_TASK_COUNT (set by
Cloud Run), ONLY_TOWNS (comma list, for tests), LIMIT (blocks per task, for tests), RETRY_INCOMPLETE=1
(re-measure blocks whose last record is incomplete or errored), MAPBOX_TASK_CAP (hard Mapbox request cap for this
task; also enforced by the persistent counter). OneMap spacing comes from ONEMAP_MIN_REQUEST_INTERVAL_SECONDS and
Mapbox spacing from MAPBOX_MIN_REQUEST_INTERVAL_SECONDS, both per task, so the totals across tasks stay within
their budgets. Resumable: blocks already present in the store are skipped.
"""

from __future__ import annotations

import gzip
import json
import os
import sys
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.adapters.routing.base import RoutingProviderError
from app.adapters.routing.journey_cache import CachingRoutingProvider, JourneyCache
from app.adapters.routing.mapbox import MapboxTrafficClient
from app.adapters.routing.onemap import OneMapRoutingProvider
from app.adapters.routing.osrm import OsrmRoutingProvider
from app.adapters.routing.request_counter import MonthlyRequestCounter, RequestCapExceeded
from app.core.config import settings
from app.engines.driving.major_road_access import compute_major_road_access
from app.engines.driving.peak_delay_mapbox import REQUESTS_PER_BLOCK, compute_peak_delay_mapbox
from app.engines.driving.route_flexibility_osm import compute_route_flexibility_osm
from app.engines.public_transport.engine import compute_public_transport_model
from app.jobs.cloud_store import open_store
from app.services.block_features import (
    calculation_version,
    incomplete_routing_state,
    source_fingerprint,
)

CHUNK_BLOCKS = 25
DRIVING_FEATURES = ("driving_baseline", "driving_route_flexibility", "driving_peak_delay")
PT_FEATURES = ("public_transport",)
FEATURES = DRIVING_FEATURES + PT_FEATURES
# Stop before a block when fewer than this many OneMap requests remain under the cap (a block uses about 37).
PT_REQUESTS_PER_BLOCK_MAX = 60
CACHE_FLUSH_EVERY_CHUNKS = 4
# A task that fails this many blocks in a row has a systematic fault: it stops instead of working through the town.
MAX_CONSECUTIVE_ERRORS = 10


def versions(features: tuple[str, ...] = DRIVING_FEATURES) -> dict[str, dict[str, str]]:
    return {
        fs: {"calculation_version": calculation_version(fs), "source_fingerprint": source_fingerprint(fs)}
        for fs in features
    }


class CappedRouting:
    """Refuses OneMap requests once the task's hard cap is reached; ``capped`` records that it happened."""

    def __init__(self, inner: Any, cap: int, already_used: int = 0) -> None:
        self._inner = inner
        self.cap = cap
        self.already_used = already_used  # requests spent by earlier attempts of this task, kept in the store
        self.capped = False

    @property
    def used(self) -> int:
        return self.already_used + self._inner.request_count

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    def _check(self) -> None:
        if self.cap and self.used >= self.cap:
            self.capped = True
            raise RequestCapExceeded(f"OneMap task cap of {self.cap} requests reached")

    def get_walking_route(self, *args: Any, **kwargs: Any) -> Any:
        self._check()
        return self._inner.get_walking_route(*args, **kwargs)

    def get_transit_route(self, *args: Any, **kwargs: Any) -> Any:
        self._check()
        return self._inner.get_transit_route(*args, **kwargs)


def assign_towns(registry: list[dict[str, Any]], task_count: int) -> list[list[str]]:
    """Greedy balance of towns (by block count) over tasks; deterministic."""
    sizes = Counter(row["town_code"] or "NONE" for row in registry)
    loads = [0] * task_count
    assigned: list[list[str]] = [[] for _ in range(task_count)]
    for town, size in sorted(sizes.items(), key=lambda item: (-item[1], item[0])):
        index = loads.index(min(loads))
        assigned[index].append(town)
        loads[index] += size
    return assigned


def read_records(store: Any, town: str) -> dict[str, dict[str, Any]]:
    """Latest stored record per block (later chunks win)."""
    latest: dict[str, dict[str, Any]] = {}
    for name in store.list(f"results/{town}/"):
        data = store.read(name)
        for line in gzip.decompress(data).decode().splitlines() if data else []:
            record = json.loads(line)
            latest[record["block_key"]] = record
    return latest


def needs_work(record: dict[str, Any] | None, retry_incomplete: bool) -> bool:
    if record is None:
        return True
    return retry_incomplete and bool(record.get("incomplete"))


def measure_block(
    block: dict[str, Any], onemap: Any, osrm: Any, mapbox: Any, prior: dict[str, Any] | None
) -> dict[str, Any]:
    lat, lng = block["latitude"], block["longitude"]
    record: dict[str, Any] = {
        "block_key": block["block_key"],
        "town_code": block["town_code"],
        "latitude": lat,
        "longitude": lng,
        "computed_at": datetime.now(UTC).isoformat(),
        "errors": [],
        "incomplete": False,
    }
    attempts = int((prior or {}).get("attempts") or 0) + 1
    record["attempts"] = attempts
    before = onemap.request_count
    major = compute_major_road_access(lat, lng, onemap, baseline=True)
    payload = {"components": [major.result.to_dict()], "routing_provider": onemap.provider_name}
    state = incomplete_routing_state("driving_baseline", payload)
    if state is not None:
        payload["benchmark_incomplete"] = {**state, "attempts": attempts, "last_attempt_at": record["computed_at"]}
        record["incomplete"] = bool(state.get("retryable"))
    record["baseline"] = payload
    record["onemap_requests"] = onemap.request_count - before
    entry_dict = ((major.result.value or {}).get("selected_entry")) if major.result.value else None
    if not entry_dict or major.selected_point is None:
        return record
    point = major.selected_point
    entry = (point.name, point.routing_coordinate[0], point.routing_coordinate[1])
    try:
        flex = compute_route_flexibility_osm(lat, lng, osrm, entry)
        record["route_flexibility"] = {"components": [flex.to_dict()], "routing_provider": osrm.provider_name}
    except RoutingProviderError as exc:
        record["errors"].append(f"route_flexibility: {type(exc).__name__}")
        record["incomplete"] = True
    before = mapbox.request_count
    try:
        peak = compute_peak_delay_mapbox(lat, lng, mapbox, entry)
        record["peak_delay"] = {"components": [peak.to_dict()], "routing_provider": mapbox.provider_name}
    except RequestCapExceeded:
        raise
    except RoutingProviderError as exc:
        record["errors"].append(f"peak_delay: {type(exc).__name__}")
        record["incomplete"] = True
    record["mapbox_requests"] = mapbox.request_count - before
    return record


def measure_pt_block(block: dict[str, Any], routing: Any, prior: dict[str, Any] | None) -> dict[str, Any]:
    from app.services.enrichment_service import _rollup_to_field

    lat, lng = block["latitude"], block["longitude"]
    record: dict[str, Any] = {
        "block_key": block["block_key"],
        "town_code": block["town_code"],
        "latitude": lat,
        "longitude": lng,
        "computed_at": datetime.now(UTC).isoformat(),
        "errors": [],
        "incomplete": False,
    }
    attempts = int((prior or {}).get("attempts") or 0) + 1
    record["attempts"] = attempts
    before = routing.request_count
    payload = {
        **_rollup_to_field(compute_public_transport_model(lat, lng, routing, strict_incomplete=True)),
        "routing_provider": routing.provider_name,
    }
    state = incomplete_routing_state("public_transport", payload)
    if state is not None:
        payload["benchmark_incomplete"] = {**state, "attempts": attempts, "last_attempt_at": record["computed_at"]}
        record["incomplete"] = bool(state.get("retryable"))
    record["public_transport"] = payload
    record["onemap_requests"] = routing.request_count - before
    return record


def main_public_transport() -> int:
    prefix = os.environ.get("RUN_PREFIX", "pt").strip("/")
    store = open_store(os.environ["STORE"])
    task_index = int(os.environ.get("CLOUD_RUN_TASK_INDEX", "0"))
    task_count = int(os.environ.get("CLOUD_RUN_TASK_COUNT", "1"))
    only = {t for t in os.environ.get("ONLY_TOWNS", "").split(",") if t}
    limit = int(os.environ.get("LIMIT", "0"))
    retry = os.environ.get("RETRY_INCOMPLETE") == "1"
    cap = int(os.environ.get("ONEMAP_TASK_CAP", "0"))

    def path(name: str) -> str:
        return f"{prefix}/{name}" if prefix else name

    raw = store.read("input/registry.jsonl.gz")
    if raw is None:
        raise SystemExit("input/registry.jsonl.gz is missing from the store")
    registry = [json.loads(line) for line in gzip.decompress(raw).decode().splitlines()]
    for row in registry:
        row["town_code"] = row.get("town_code") or "NONE"
    towns = assign_towns(registry, task_count)[task_index]
    if only:
        towns = [t for t in towns if t in only]
    store.write(path("meta/versions.json"), json.dumps(versions(PT_FEATURES), indent=1).encode())

    cache = JourneyCache()
    for name in store.list(path("cache/")):
        cache.load(store.read(name))
    cache_name = path(f"cache/journeys-task{task_index}.json.gz")

    used_name = path(f"meta/onemap-used-task{task_index}.json")
    saved_used = store.read(used_name)
    onemap = OneMapRoutingProvider()
    capped = CappedRouting(onemap, cap, int(json.loads(saved_used)["used"]) if saved_used else 0)
    routing = CachingRoutingProvider(capped, cache)
    stats: Counter[str] = Counter()
    done_in_run = 0
    stopped: str | None = None
    flushes = 0
    consecutive_errors = 0
    chunk_no = int(datetime.now(UTC).timestamp())
    print(
        f"pt task {task_index}/{task_count} towns={towns} cap={cap} cache_loaded={cache.loaded}",
        file=sys.stderr,
        flush=True,
    )
    try:
        for town in towns:
            existing = _read_prefixed(store, path(f"results/{town}/"))
            blocks = [b for b in registry if b["town_code"] == town and needs_work(existing.get(b["block_key"]), retry)]
            buffer: list[dict[str, Any]] = []

            def flush(town: str = town, force_cache: bool = False) -> None:
                nonlocal chunk_no, buffer, flushes
                if buffer:
                    data = gzip.compress("\n".join(json.dumps(r, default=str) for r in buffer).encode())
                    chunk_no += 1
                    store.write(path(f"results/{town}/task{task_index}-{chunk_no}.jsonl.gz"), data)
                    buffer = []
                    flushes += 1
                store.write(used_name, json.dumps({"used": capped.used}).encode())
                if force_cache or (flushes and flushes % CACHE_FLUSH_EVERY_CHUNKS == 0):
                    store.write(cache_name, cache.dump())

            for block in blocks:
                if limit and done_in_run >= limit:
                    break
                if cap and cap - capped.used < PT_REQUESTS_PER_BLOCK_MAX:
                    stopped = "OneMap task cap reached"
                    break
                try:
                    record = measure_pt_block(block, routing, existing.get(block["block_key"]))
                except Exception as exc:  # one block failing must not stop the town
                    stats[f"error:{type(exc).__name__}"] += 1
                    if capped.capped:
                        stopped = "OneMap task cap reached"
                        break
                    consecutive_errors += 1
                    if consecutive_errors <= 3 or consecutive_errors == MAX_CONSECUTIVE_ERRORS:
                        print(f"pt task {task_index} {block['block_key']}: {exc!r}", file=sys.stderr, flush=True)
                    if consecutive_errors >= MAX_CONSECUTIVE_ERRORS:
                        raise SystemExit(f"{consecutive_errors} blocks in a row failed; last error: {exc!r}") from exc
                    continue
                consecutive_errors = 0
                if capped.capped:  # the cap cut this block short; its record would be partial
                    stopped = "OneMap task cap reached"
                    break
                buffer.append(record)
                done_in_run += 1
                stats["incomplete" if record["incomplete"] else "ok"] += 1
                if len(buffer) >= CHUNK_BLOCKS:
                    flush()
                    print(
                        f"pt task {task_index} {town}: {done_in_run} blocks, onemap={onemap.request_count} "
                        f"cache_hits={cache.hits} misses={cache.misses} hit_rate={cache.hit_rate():.3f} "
                        f"entries={len(cache)}",
                        file=sys.stderr,
                        flush=True,
                    )
            flush(force_cache=True)
            if stopped or (limit and done_in_run >= limit):
                break
    finally:
        store.write(cache_name, cache.dump())
        store.write(used_name, json.dumps({"used": capped.used}).encode())
        onemap.close()
    summary = {
        "task": task_index,
        "mode": "public_transport",
        "towns": towns,
        "blocks": done_in_run,
        "outcomes": dict(stats),
        "onemap_requests": onemap.request_count,
        "onemap_requests_all_attempts": capped.used,
        "onemap_task_cap": cap,
        "journey_cache": {"hits": cache.hits, "misses": cache.misses, "entries": len(cache), "loaded": cache.loaded},
        "stopped": stopped,
    }
    store.write(
        path(f"meta/summary-task{task_index}-{int(datetime.now(UTC).timestamp())}.json"), json.dumps(summary).encode()
    )
    print(json.dumps(summary), flush=True)
    return 0


def _read_prefixed(store: Any, prefix: str) -> dict[str, dict[str, Any]]:
    latest: dict[str, dict[str, Any]] = {}
    for name in store.list(prefix):
        data = store.read(name)
        for line in gzip.decompress(data).decode().splitlines() if data else []:
            record = json.loads(line)
            latest[record["block_key"]] = record
    return latest


def main() -> int:
    if os.environ.get("MODE") == "public_transport":
        return main_public_transport()
    store = open_store(os.environ["STORE"])
    task_index = int(os.environ.get("CLOUD_RUN_TASK_INDEX", "0"))
    task_count = int(os.environ.get("CLOUD_RUN_TASK_COUNT", "1"))
    only = {t for t in os.environ.get("ONLY_TOWNS", "").split(",") if t}
    limit = int(os.environ.get("LIMIT", "0"))
    retry = os.environ.get("RETRY_INCOMPLETE") == "1"
    task_cap = int(os.environ.get("MAPBOX_TASK_CAP", "0"))

    raw = store.read("input/registry.jsonl.gz")
    if raw is None:
        raise SystemExit("input/registry.jsonl.gz is missing from the store")
    registry = [json.loads(line) for line in gzip.decompress(raw).decode().splitlines()]
    for row in registry:
        row["town_code"] = row.get("town_code") or "NONE"
    towns = assign_towns(registry, task_count)[task_index]
    if only:
        towns = [t for t in towns if t in only]
    store.write("meta/versions.json", json.dumps(versions(), indent=1).encode())

    # Persistent Mapbox counter: seeded from the store so a restarted task keeps its count.
    counter_name = f"meta/mapbox-task-{task_index}.json"
    counter_path = Path(settings.mapbox_request_counter_path)
    saved = store.read(counter_name)
    counter_path.parent.mkdir(parents=True, exist_ok=True)
    counter_path.write_bytes(saved or b"{}")
    counter = MonthlyRequestCounter(counter_path, task_cap or settings.mapbox_monthly_request_cap)

    onemap = OneMapRoutingProvider()
    osrm = OsrmRoutingProvider()
    if not osrm.is_up():
        raise SystemExit("OSRM is not reachable")
    mapbox = MapboxTrafficClient(counter=counter)
    stats: Counter[str] = Counter()
    done_in_run = 0
    stopped: str | None = None
    chunk_no = int(datetime.now(UTC).timestamp())
    print(f"task {task_index}/{task_count} towns={towns}", file=sys.stderr, flush=True)
    try:
        for town in towns:
            existing = read_records(store, town)
            blocks = [b for b in registry if b["town_code"] == town and needs_work(existing.get(b["block_key"]), retry)]
            buffer: list[dict[str, Any]] = []

            def flush(town: str = town) -> None:
                nonlocal chunk_no, buffer
                if not buffer:
                    return
                data = gzip.compress("\n".join(json.dumps(r, default=str) for r in buffer).encode())
                chunk_no += 1
                store.write(f"results/{town}/task{task_index}-{chunk_no}.jsonl.gz", data)
                store.write(counter_name, counter_path.read_bytes())
                buffer = []

            for block in blocks:
                if limit and done_in_run >= limit:
                    break
                if counter.cap - counter.used() < REQUESTS_PER_BLOCK:
                    stopped = "Mapbox task cap reached"
                    break
                try:
                    record = measure_block(block, onemap, osrm, mapbox, existing.get(block["block_key"]))
                except RequestCapExceeded as exc:
                    stopped = str(exc)
                    break
                except Exception as exc:  # one block failing must not stop the town
                    stats[f"error:{type(exc).__name__}"] += 1
                    continue
                buffer.append(record)
                done_in_run += 1
                stats["incomplete" if record["incomplete"] else "ok"] += 1
                if len(buffer) >= CHUNK_BLOCKS:
                    flush()
                    print(
                        f"task {task_index} {town}: {done_in_run} blocks, "
                        f"onemap={onemap.request_count if onemap else 0} "
                        f"mapbox={mapbox.request_count}",
                        file=sys.stderr,
                        flush=True,
                    )
            flush()
            if stopped or (limit and done_in_run >= limit):
                break
    finally:
        store.write(counter_name, counter_path.read_bytes())
        onemap.close()
        osrm.close()
        mapbox.close()
    summary = {
        "task": task_index,
        "towns": towns,
        "blocks": done_in_run,
        "outcomes": dict(stats),
        "onemap_requests": onemap.request_count,
        "osrm_requests": osrm.request_count,
        "mapbox_requests": mapbox.request_count,
        "mapbox_task_used": counter.used(),
        "stopped": stopped,
    }
    store.write(
        f"meta/summary-task{task_index}-{int(datetime.now(UTC).timestamp())}.json", json.dumps(summary).encode()
    )
    print(json.dumps(summary), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
