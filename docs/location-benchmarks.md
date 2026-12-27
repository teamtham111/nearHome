# Block-level location measurements and benchmarks

NearHome's Public Transport and Driving features describe the building, not
the individual flat. This document covers how they are calculated once per
HDB block, which providers are used for what, how each approved measurement
is stored separately from its comparisons, and how
"Better than X% of HDB blocks in Singapore / in [town]" is produced.

## 1. Block identity

| Item | Implementation |
| --- | --- |
| Block key | `"<BLOCK>|<STREET>"`, e.g. `291|BUKIT BATOK EAST AVENUE 6` (`app/utils/hdb_block_identity.py`). Block number alone is never used. |
| Street normalisation | The shared `canonical_hdb_address_key` normalisation plus expansion of HDB abbreviations (`BT`→`BUKIT`, `NTH`→`NORTH`, `C'WEALTH`→`COMMONWEALTH`, a leading `ST`→`SAINT`, …) so HDB data and listing-portal spellings agree. Fair-price transaction matching is unchanged. |
| Reference registry | `hdb_blocks` table / `data_pipeline/fixtures/hdb_blocks.json`, built from HDB Property Information. |
| Listing → block | `resolve_block` (`app/services/block_features.py`): OneMap postal code first, then block + street from the listing address, then block + street returned by the geocoder. Stored on `confirmed_listings.block_key` and in the `block_identity` enriched field. |
| Unregistered blocks | A listing whose block is not in the registry still gets a block key, so units in the same building share results; it is compared against published groups but never added to them. |
| Starting point | The registry's OneMap coordinate for the block, shared by every unit. |

Registry snapshot used for this work (HDB dataset updated 2026-10-08):
13,392 buildings, 10,817 residential blocks, **10,817 geocoded (100%)** — every
OneMap match had the same block number on an equivalent street; 1,290 needed
abbreviation matching; no two blocks share a coordinate or postal code. Town
membership uses HDB's `bldg_contract_town` codes and the legend HDB publishes
in the dataset metadata (26 towns plus Central Area). Cross-check: 9,723
blocks also appear in resale transactions and all 9,723 carry the same town
name there (0 disagreements).

## 2. Providers and what is shared

| Feature set (`block_location_features`) | Provider | Components | Ranked? |
| --- | --- | --- | --- |
| `public_transport` | OneMap (free) walking + scheduled transit, LTA bus data, curated rail graph | Access, Bus coverage, MRT reach, Route resilience | Yes — five measurements (route resilience's count is evidence only) |
| `driving_baseline` | OneMap (free) driving + walking, SLA/OSM major-road catalogue, HDB carpark data | Major-road access (baseline), Parking convenience | Major-road baseline only |
| `driving_google_evidence` | Google (paid), shortlisted homes only | Route flexibility, Estimated peak-hour delay | Never |

Unit- or buyer-specific information (fair price, lease, storey, schools,
named schools, personal journeys) is not stored per block and is unchanged.

**OneMap provider** (`app/adapters/routing/onemap.py`): walk/drive
`total_time` seconds → minutes; transit `duration`/`walkTime`/`transitTime`
seconds and `startTime`/`endTime` epoch milliseconds → Asia/Singapore times;
LTA services matched on `routeShortName` (`158`), never `SBST BUS 158`; bus
and rail legs keep their vehicle type; route geometry, provider and retrieval
time are kept. Itinerary duration runs from its own start, and OneMap's
`waitingTime` is not added, because Access already adds its frequency-based
scheduled wait. Results are labelled scheduled, not live. Driving
alternatives, traffic-aware driving and matrices raise
`RoutingUnavailableError`; when OneMap is not configured every call fails as
a provider error. There is no fallback to a paid provider. Requests are
spaced by `ONEMAP_MIN_REQUEST_INTERVAL_SECONDS` (0.3 s) process-wide, with
retry and backoff on 401/429/5xx.

**Feeder transit time assumption**: Access's feeder routes are requested for
the next weekday at 08:00 Asia/Singapore (`feeder_departure_hour`), matching
the AM-peak frequency period the bus model already uses, so results do not
depend on when a job runs (previously "now").

**Baseline major-road access** (approved definition change): baseline
estimated driving time from the block to a validated entry onto an SLA
Major Road. The catalogue, candidate shortlist (nearest 10 catalogue
entries), sustained-entry geometry validation and selection rule (fastest
validated entry) are unchanged. The OneMap response geometry is validated
directly, so the previous separate Google detail/alternatives request is no
longer needed. The old "validate only the fastest 3" cap existed to limit
paid Google detail requests; with geometry included in every OneMap response
it is removed, and every routed candidate is validated. In the pilot this
changed Bishan Street 12 from 5/10 blocks assessed (the fastest three were
flyover/frontage entries that correctly failed validation) to 10/10, all
entering Braddell Road. A route that does
not show sustained aligned travel on the intended road is rejected; nearby
but unvalidated entries are never accepted. The stored value carries
`measurement = baseline_estimated_driving_time`, `traffic_aware = false`,
provider and the selected/validated entries.

**Google evidence for shortlisted homes**: route flexibility uses Google
alternatives to the validated entries with the existing overlap/practical-
detour logic, and reports alternatives found, independence and extra travel
time, noting that alternatives are not exhaustive. Estimated peak-hour delay
requests Google traffic-aware times at weekday 08:00 and 22:00 from the same
block to the exact entry chosen by the baseline measurement; it never
subtracts a OneMap time from a Google time. If either result is missing or
not traffic-aware, the delay is unavailable — never zero. Controls:
`GOOGLE_DRIVING_EVIDENCE_ENABLED` (false by default since the cost guards: listings then use the stored OSRM flexibility and Mapbox peak delay instead), reuse of a
block's stored evidence for `BLOCK_FEATURE_MAX_AGE_DAYS_DRIVING` (7) days and
only while it is anchored on the same baseline entry. Without this evidence
the two components are unavailable and the driving rollup is shown as partial.

**Reuse rules**: a stored block result is reused only when its calculation
version (engine code version + provider + time assumption + configuration
hash) and reference-data fingerprint (hashes/timestamps of the files it
read, plus demo/live mode) match, and it is younger than
`BLOCK_FEATURE_MAX_AGE_DAYS_PUBLIC_TRANSPORT` (30) /
`BLOCK_FEATURE_MAX_AGE_DAYS_DRIVING_BASELINE` (90) days.

**Incomplete block results** (Public Transport and baseline driving): a result
that rests on routing requests that failed after the single retry (the retry waits
`ROUTE_RETRY_PAUSE_SECONDS_BENCHMARK`, 5 s in the job and
`ROUTE_RETRY_PAUSE_SECONDS_LIVE`, 0.5 s for a listing) is stored with status
`incomplete`, as evidence, and is never treated as a current result.
`measure` re-measures such a block on later runs, at most
`BLOCK_FEATURE_MAX_INCOMPLETE_ATTEMPTS` (3) attempts in total, and only when a
failed request could succeed later (a definitive "no route" answer or a
flagged walking detour is deterministic and not retried). A result that is
complete but genuinely finds no access is final. The live listing path never
reuses a stored incomplete result: it calculates for the listing, and never
stores an incomplete one. `status` reports `incomplete_blocks`,
`incomplete_will_retry`, `incomplete_retries_exhausted`, `incomplete_final` and
the reasons.

*Driving retry.* The same rule applies to the baseline major-road result: if
the routes that came back did not validate and some requests failed
transiently (or all of them did), the result is stored as incomplete evidence,
re-selected by later `measure` runs up to the attempt cap, never reused live
and never ranked. A validated entry, routes that returned but none validated,
and a definitive "no route" answer are final.

**Walking detours** (implausibly long routed walks; ratio 3.0 and a 600 m
floor) are counted separately from failed requests. A flagged station is
always dropped; no walk is invented for it. `walking_detour_policy` decides
what a flagged bus-stop walk does: `hybrid_routed` (default, `pt-9`) applies
the `hybrid` test (the nearest candidate bus stop by straight line is flagged,
or half or more of the candidate bus stops are flagged) but never unranks the
block: when the test is met, the flagged bus stops keep their routed walk
time, however long, so the block ranks where its real walk puts it (usually
near the bottom). Otherwise a flagged stop is dropped and the block is
unchanged. The flag stays in the evidence (`walking_detours`, with
`kept_routed_walk`). `hybrid` and `unrank_block` (which make the block
incomplete and unranked) and `drop_stop` remain available.

**Permanent 404 for a feeder pair** (`pt-9`). OneMap answers HTTP 404 for a
journey it cannot route, for example between a bus stop and the station it
stands beside. That is a permanent answer, not a failed request: the pair is
dropped (listed in `dropped_feeder_pairs`) and does not make the block
incomplete. If the stop is under `feeder_adjacent_max_metres` (50 m) from the
station and the station is not already a direct walk, the block gets a direct
walk entry to it: the routed walk to the stop plus the straight-line gap at the
same walking pace.

**Genuine nothing ranks last.** A block with no bus stop in the 400 m
coverage catchment, or no qualifying rail entry, measures 0 corridors or 0
stations rather than being unavailable (the marker is kept on the unassessed
component; before `pt-9` the component constructor wrongly cleared it).

**Nearest-plus-road-diverse first batch** (major-road drive time,
`drive-baseline-6`). The free baseline routes entries in batches of 10,
widening only when nothing validates. The first batch is the deduplicated
union of the plain nearest-first top 10 and the road-diverse top 10 (roads
ordered by their nearest entry, entries interleaved across roads), kept in
nearest-first order, so a block's nearest entries are never dropped for road
diversity and a dense road cannot crowd out other roads. It holds at most 20
entries (about 50% more requests than before on blocks with dense roads).
Later batches (`drive-baseline-9`) take the remaining entries in plain nearest-first order, 10 at a time. If a batch ends with exactly one validated entry and more batches remain, one more batch is routed before stopping (`drive-baseline-7`), because a lone passing entry may not be the best; two or more passing entries stop at once. From `drive-baseline-9` a route also validates when its sustained aligned run is 55–60 m and it comes within 5 m of the road (a short link or slip road that genuinely joins it); a parallel road never gets that close.
The paid Google path keeps plain nearest-first and is unchanged.

## 3. Approved measurements

| Measurement | Source field | Better |
| --- | --- | --- |
| Time to enter the public-transport network | Access `selected_access_path.generalised_access_cost` | Lower |
| Distinct direct bus corridors | Bus coverage `direct_corridors` | Higher |
| Extra bus corridors with one same-stop transfer | Bus coverage `one_transfer_new_corridors` | Higher |
| Towns within 60 min by direct bus | `data_pipeline/fixtures/bus_area_counts.json`, first count for every registered block | Higher |
| Towns within 60 min by bus, changing once at most | The same file, second count | Higher |
| MRT/LRT stations within 30 rail minutes | MRT reach zero + one + multi-transfer buckets | Higher |
| Backup entry time (best Access path with a different stop/station and a different corridor/line) | Access paths `generalised_access_cost`, shown as `total_expected_minutes` | Lower; none independent = worst, Access failed = unavailable |
| Baseline estimated drive to a major road | Major-road access `baseline_duration_minutes` (OneMap baseline only) | Lower |

Each is a separate comparison; there is no overall Public Transport or
Driving ranking and the bus measurements are never combined.

The counts of areas come from the LTA bus data, not from a stored block result, and need no routing requests. Both
check the same 37 areas from the same stops (a 10 min walk) with the same time limit, so allowing a change never
gives fewer areas than direct buses alone. `node apps/web/scripts/rank-bus-areas.mjs` writes them with the same code
as the results page's map and stops if a block breaks that rule; run it, then `publish`, after refreshing the bus
data. In a buyer's public transport score they replace the two corridor counts, which are still ranked and are used
only where a block has no counts of areas. Deploy the API and run `publish` before the web.

Status rules: `measured`; `worst` (Access calculated with no practical entry
path — ranks below every value, ties with other such blocks); `unavailable`
(provider error, not assessed, unsupported, or a non-baseline/non-OneMap
major-road result) — never joins a group and is never treated as zero.

Evidence only, never ranked: overall composites, route flexibility (including
distinct major roads and independent routes), estimated peak-hour delay,
parking (walk time/distance, selected and alternative carparks, type,
shelter, restrictions, capacity, live and historical availability), schools
and personal journeys.

**Genuine nothing versus failure** (`measurements-v3`, backup rule `measurements-v4`). When data loaded and
routing succeeded but nothing practical exists, the block ranks last instead of
dropping out: no walkable stop within 400 m, or no direct corridor running at
15 minutes or better, gives 0 corridors for both bus measures; Access
confirming no qualifying rail entry gives 0 MRT stations; Access with no entry
path, or with no independent backup path, is `worst`. Provider, routing,
reference-data and incomplete-Access failures stay `unavailable`. The drive to
a major road keeps "no validated entry" as `unavailable`, because a failed
validation can be our own road-matching fault. The published summary lists,
per measurement and per town, how many blocks are measured, worst and
unavailable (`town_coverage`).

**Backup independence** (`measurements-v4`, bus numbers since `measurements-v7`, `measurements-v8` for changes). A path's dependencies are its bus corridor, every bus number it uses (for the selected path, every bus calling at its stop, but not one it only changes to later) and the rail lines of the station it reaches (a feeder bus ends at a station; a direct walk is the station). A backup must board at a different stop or station and share no bus or line with the selected path, so the same buses at the next stop are not a backup, and a feeder to another East-West station does not back up a walk into an East-West station.

**Showing minutes.** Access cost and backup entry time are weighted costs used
only for ranking (walk x1.25, wait x1.5, ...). People are shown the selected
path's real `total_expected_minutes` (walk plus wait, plus in-vehicle time for
feeder paths); where that is missing the value is labelled an access score.

## 4. Comparison rules

- Reference set: every HDB residential block in HDB Property Information,
  independent of listings and search filters; each block counts once.
- Better than X% = `100 × blocks with a strictly worse measurement ÷ valid
  comparison blocks`, floored; the subject block is excluded; ties are never
  worse; 100% only when every other block is strictly worse.
- Suppression: withheld when the group has fewer than 100 (Singapore) or 30
  (town) valid comparison blocks, or when under 50% of the group's
  residential blocks have a valid measurement. Group size, reference size and
  coverage are stored with every result. A benchmark is described as complete
  only at ≥99.9% coverage; otherwise the UI shows the share measured.
- Compatibility: a published version is served only if its measurement
  version, ranking version and every calculation version match the running
  code. Rows outside the approved list are never returned. Results computed
  from a different provider, version or reference fingerprint are excluded
  when a version is built.

## 5. Storage and publishing

| Table | Contents |
| --- | --- |
| `hdb_blocks` | Registry, town, postal code, OneMap coordinate, source timestamp. |
| `block_location_features` | Per block × feature set: measurements, full result (gzip), calculation version, fingerprint, origin, timestamp. |
| `location_benchmark_versions` | One build: ranking/measurement/calculation versions, providers, time assumptions, reference fingerprints and file timestamps, registry snapshot date, coverage summary. `building` → `published` → `superseded`. |
| `location_benchmark_results` | Per block × approved measurement: value, status, Singapore and town comparison. |
| `location_benchmark_cohorts` | Sorted distribution per measurement and group, for listings outside the published results. |

Versions are built from stored measurements only, in one transaction, and
become visible only when flipped to `published`. The comparison API reads the
published version; it never recalculates the national dataset.

## 6. Free backfill and refresh

From `apps/api` with `DATABASE_URL` set (use a disposable database for trials):

```bash
alembic upgrade head
python -m app.jobs.location_benchmarks load-registry       # committed registry fixture
python -m app.jobs.location_benchmarks status
python -m app.jobs.location_benchmarks measure --features public_transport --town BH --limit 50 --max-requests 3000
python -m app.jobs.location_benchmarks measure --features driving_baseline --max-requests 5000
python -m app.jobs.location_benchmarks publish
```

The job only accepts `public_transport` and `driving_baseline`, only uses the
free provider, and refuses to run with anything else, so it makes zero Google
calls. It skips current results, so re-running resumes an interrupted run and
refreshes only what changed after a reference-data update. `--max-requests`
bounds OneMap usage per run. Registry refresh:
`data_pipeline/ingest_hdb_blocks.py --live --persist-db` (reuses earlier
geocodes). The scheduled pipeline (`core`/`all`) refreshes the registry only;
measuring is run explicitly.

Before a nationwide run, confirm OneMap's REST routing quota and terms for
bulk use and persistence. Upper bounds are about 37 OneMap requests per block
for Public Transport and about 15 for the driving baseline.

## 7. Rollout and rollback

| Setting | Effect |
| --- | --- |
| `LOCATION_BENCHMARK_DISPLAY=shadow` (default) | Comparisons returned by the API next to existing scores; UI unchanged. |
| `LOCATION_BENCHMARK_DISPLAY=on` | Approved components show "Better than X% of HDB blocks in Singapore" and "…in [town]" with the raw measurement; flexibility, peak delay and parking are labelled evidence only; "/100" rings are hidden. |
| `LOCATION_BENCHMARK_DISPLAY=off` | No benchmark data in responses. |
| `BLOCK_FEATURE_REUSE_ENABLED=false` | No block association or reuse; every listing is calculated individually. |
| `GOOGLE_DRIVING_EVIDENCE_ENABLED=false` (default) | No Google calls for driving; listings read route flexibility (OSRM) and peak delay (Mapbox) stored per block by the nationwide block run, and show them as not yet measured when a block has none. |
| `GOOGLE_DRIVING_EVIDENCE_ENABLED=true` | Listings request flexibility and peak delay from Google per block, reused for 7 days. |
| `alembic downgrade 010_session_feedback` | Drops only the new tables and `confirmed_listings.block_key`. |

Enable `on` only after a published version covers enough blocks: until then
comparisons are withheld and the UI says so.

## Route flexibility (OSRM) and peak-hour delay (Mapbox)

Two further ranked driving measurements, both derived from each block's stored baseline major-road entry:

- `drive_next_road_extra_minutes` (feature set `driving_baseline`, lower is better): the backup drive to a major road
  minus the usual one. The backup is the quickest validated entry in the saved baseline whose drive uses at most two
  thirds of the usual drive (points within 25 m count as the same road), so it still helps when the usual way is
  jammed. It can join another major road, or the same one by another path. A block with none among its measured
  drives ranks last and shows "No backup available"; it is unavailable if a request failed or the usual drive has no
  saved path. The baseline stops routing once two entries pass, so a block can have a backup that was never tried.
  It needs no new requests: `publish` extracts it from the saved payloads. It is shown on the comparison page in
  place of route flexibility and is not counted in a buyer's driving score. Deploy the API and run `publish` before
  the web. The limits live in `major_road_geometry.py`, not `DrivingConfig`, whose hash names the saved baseline, and
  are repeated in the web's `lib/map-evidence.ts`.
- `drive_route_flexibility_extra_minutes` (feature set `driving_route_flexibility`, lower is better): a self-hosted
  OSRM (`scripts/osrm-setup.sh`, free and unlimited) returns the fastest route plus up to three alternatives to four
  destinations: the block's selected entry, CBD (Raffles Place), Jurong East and Tampines. An alternative is practical
  within 1.3x the fastest time and independent if it shares under 50% of its length with the fastest route. The value
  is the mean over the four destinations of each one's best independent extra minutes; a destination with none
  counts as 0.3 x its fastest minutes (the practical-limit gap, a disclosed stand-in), and a block with none to any
  destination ranks last. Alternative counts, overlaps and roads used are evidence only. Times are OSM free-flow, not traffic-aware.
- `drive_peak_delay_minutes` (feature set `driving_peak_delay`, lower is better): Mapbox `driving-traffic` typical
  traffic for the next Tuesday at 08:00 versus 11:00 (Asia/Singapore) to two destinations (the block's selected entry and CBD
  Raffles Place); the value is the mean of the per-destination delay floored at zero. 4 requests a block. Every request is reserved on a hard monthly
  counter (`MAPBOX_MONTHLY_REQUEST_CAP`, default 1,000, never above the 100,000 free tier; file
  `MAPBOX_REQUEST_COUNTER_PATH`) before it is sent. `MAPBOX_ACCESS_TOKEN` is read from `apps/api/.env`.

Neither runs by default: `measure --features driving_route_flexibility` and `measure --features driving_peak_delay
[--max-requests N]` (both need the block's `driving_baseline` first; blocks without it are skipped, nothing is
requested). Nationwide, about 10,800 blocks: OSRM 4 free local requests each; Mapbox 4 each (about 43,000 requests,
which needs the cap raised deliberately and uses under half of the month's free tier).

Six blocks (443A, 443C, 449, 450 and 452 in Bukit Panjang, and 108 Jalan Rajah) use a non-traffic Google Routes baseline because OneMap's routes could not reach the major road; they are ranked with the OneMap baselines (`measurements-v6`).
