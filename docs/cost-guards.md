# Staying inside provider free tiers

NearHome calls a few metered services. Each one is either avoided, reused or
hard-capped so that normal use stays inside its free allowance. Free-tier
figures were checked on 2026-12-18; providers change them, so re-check before
raising a cap.

## Where paid calls can still happen

| Provider | What calls it | Free allowance | Guard |
| --- | --- | --- | --- |
| Gemini (Smart Paste) | 1 call per paste (a schema retry can add a second for Groq-style providers) | Paid from prepaid credit (the Flash free tier is about 20 a day) | Counted, not capped, by default (`LLM_DAILY_REQUEST_CAP=-1`; set 16 to stay in the free tier); identical text reused for `SMART_PASTE_REUSE_DAYS` (30); `SMART_PASTE_DAILY_CAP_PER_SESSION` (15) and `SMART_PASTE_DAILY_CAP_PER_CLIENT` (60 per network address, across comparisons) |
| Mapbox `driving-traffic` | Saved-place drives (1 per home and place); the nationwide block run (separate cap) | 100,000 a month per account | `MAPBOX_JOURNEYS_MONTHLY_REQUEST_CAP` (30,000) on the shared counter; journeys reused for `JOURNEY_CACHE_MAX_AGE_DAYS` (14); trips added or changed on the comparison page are limited by `TRIP_CHANGES_DAILY_CAP_PER_CLIENT` (100 per network address) |
| Google Routes | Only if `GOOGLE_DRIVING_EVIDENCE_ENABLED=true` or `JOURNEY_ROUTING_PROVIDER=google` | Compute Routes 10,000 Essentials / 5,000 Pro a month; Route Matrix the same, per element | `GOOGLE_ROUTES_MONTHLY_REQUEST_CAP` (4,000), `GOOGLE_ROUTE_MATRIX_MONTHLY_ELEMENT_CAP` (4,000) |
| Google Places | Saved-place search, only if `PLACES_ENDPOINTS_ENABLED=true`: 1 call per new search text and 1 per new place picked | 10,000 Autocomplete requests and 10,000 Place Details Essentials a month | `GOOGLE_PLACES_MONTHLY_REQUEST_CAP` (8,000 for both together); answers stored and reused; `PLACES_DAILY_CAP_PER_CLIENT` (200 new requests per network address) |

Free and only rate-limited: OneMap (geocoding, block measurements, saved-place
transit), LTA DataMall, data.gov.sg, the self-hosted OSRM.

## How the counter works

`app/services/provider_usage.py` reserves each request in the `provider_usage`
table *before* it is sent, with one conditional `UPDATE`, so every container
and worker shares one count and a race cannot pass the cap. Past the cap the
request is refused and the feature shows as unavailable (Smart Paste returns
429 and asks for manual entry). If the counter cannot be reached, the request
is refused too. Periods are Singapore calendar months or days; caps sit at
about 80% of the allowance because providers reset on their own calendar.

`GET /api/v1/provider-usage` shows each counter's use and cap for the current
period (counts only, no keys or listing data).

## Saved-place search

The search box asks, in order: stored answers (`place_searches`,
`place_details`), Google Places, then OneMap. OneMap is used when Google is
switched off, fails, finds nothing or is at a cap. Stored answers do not
expire: NearHome's owner confirmed on 2026-12-26 that Google permits storing
them. School search always uses OneMap.

A listing's address is located from our own HDB block registry. OneMap is asked
only for a block that is not in it.

To switch Google on: run migration 014, enable Places API (New) for the
`GOOGLE_MAPS_API_KEY` project, then set `PLACES_ENDPOINTS_ENABLED=true` on the
API. To switch it off, remove that setting; the web app needs no change.

## Clinics and supermarkets near each block

`data_pipeline/collect_google_places.py` collects these once for all of
Singapore. The December 2026 run used 774 Text Search and 254 Nearby Search
requests (5,000 of each are free a month). It counts every request in its
output folder, has a hard cap for each kind, and a rerun repeats nothing. It
does not share the API's counter, so check the month's use first.

The results never go into this public repository. To use a new build:

    python data_pipeline/build_nearby_amenities.py singapore.osm.pbf --google places.json --output amenities.json
    cd apps/api && python -m app.jobs.load_amenities amenities.json

Then set the same `AMENITY_DATA_TOKEN` on the API and the web server (not as a
`NEXT_PUBLIC_` variable). Without it, or when the API can't be reached, the
page uses `apps/web/src/data/nearby-amenities.json`. To undo a build, delete the
newest `amenity_datasets` row. The web server reads it again within 6 hours.

## What changed for listings

* Route flexibility and peak-hour delay are read from the block's stored
  OSRM and Mapbox results from the nationwide block run. A block without them shows
  both as not yet measured; nothing is requested live.
* Saved-place journeys: transit through OneMap (scheduled timetables, no
  live delays) and driving through Mapbox typical traffic for the chosen
  departure. Set `JOURNEY_ROUTING_PROVIDER=google` to go back to the Google
  route matrix, which is then capped as above.

Per-session daily caps and the per-minute rate limit are kept in memory and
reset when a container restarts; the database counter is the hard stop.

## Refreshing block results

The nationwide block run is a one-off job, not a schedule. Stored transport
and baseline-driving results are reused for 90 days
(`BLOCK_FEATURE_MAX_AGE_DAYS_PUBLIC_TRANSPORT`, `..._DRIVING_BASELINE`);
after that the first listing in a block recalculates with OneMap, which is
free. Stored OSRM flexibility and Mapbox peak delay do not expire. Re-running
the job every few months keeps listings fast; it is not needed for cost.
