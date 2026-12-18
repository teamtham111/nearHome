# Staying inside provider free tiers

NearHome calls a few metered services. Each one is either avoided, reused or
hard-capped so that normal use stays inside its free allowance. Free-tier
figures were checked on 2026-12-18; providers change them, so re-check before
raising a cap.

## Where paid calls can still happen

| Provider | What calls it | Free allowance | Guard |
| --- | --- | --- | --- |
| Gemini (Smart Paste) | 1 call per paste (a schema retry can add a second for Groq-style providers) | Flash free tier about 20 a day | `LLM_DAILY_REQUEST_CAP` (16 a day); identical text reused for `SMART_PASTE_REUSE_DAYS` (30); `SMART_PASTE_DAILY_CAP_PER_SESSION` (15) |
| Mapbox `driving-traffic` | Saved-place drives (1 per home and place); the nightly block run (separate cap) | 100,000 a month per account | `MAPBOX_JOURNEYS_MONTHLY_REQUEST_CAP` (30,000) on the shared counter; journeys reused for `JOURNEY_CACHE_MAX_AGE_DAYS` (14) |
| Google Routes | Only if `GOOGLE_DRIVING_EVIDENCE_ENABLED=true` or `JOURNEY_ROUTING_PROVIDER=google` | Compute Routes 10,000 Essentials / 5,000 Pro a month; Route Matrix the same, per element | `GOOGLE_ROUTES_MONTHLY_REQUEST_CAP` (4,000), `GOOGLE_ROUTE_MATRIX_MONTHLY_ELEMENT_CAP` (4,000) |
| Google Places | Only if `PLACES_ENDPOINTS_ENABLED=true` (the web app does not use it) | 10,000 a month | `GOOGLE_PLACES_MONTHLY_REQUEST_CAP` (8,000) |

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

## What changed for listings

* Route flexibility and peak-hour delay are read from the block's stored
  OSRM and Mapbox results from the nightly run. A block without them shows
  both as not yet measured; nothing is requested live.
* Saved-place journeys: transit through OneMap (scheduled timetables, no
  live delays) and driving through Mapbox typical traffic for the chosen
  departure. Set `JOURNEY_ROUTING_PROVIDER=google` to go back to the Google
  route matrix, which is then capped as above.

Per-session daily caps and the per-minute rate limit are kept in memory and
reset when a container restarts; the database counter is the hard stop.
