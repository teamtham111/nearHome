# Changelog

Project changes are recorded newest first. Each entry uses the local timestamp
and briefly describes the files or behavior changed.

## 2027-01-03 00:55:00 +08:00 (Asia/Singapore)

- The laundry day look, on every page. The comparison's box, chips and table are now HDB blocks with one
  floor per measure and the scores hung out as washing: one shirt is one point out of 10
  (components/laundry). The best match is the tallest block, with the sun and a cheering grandma.
- "Change priorities" opens a list, and nothing moves until "Use these".
- New styles are in app/laundry.css, loaded after globals.css; the colours, DM Sans and Gabarito are
  tokens in globals.css and tailwind.config.js. New logo (public/logo.svg) and sun tab icons.
- Nearby amenities and trips have no score from the API, so their shirts are display only: 20 places fill
  the line, and a trip uses the same scale as journeyScore. Web only, no migration.
- The sample flats' space, lease and best match now use the real scoring rules (demo/fixtures.ts).
- "How we compare flats" explains Top and Bottom with the same shirts. The sample comparison no longer
  repeats the Start button beside the best match; it stays in the header.

## 2026-12-27 19:20:00 +08:00 (Asia/Singapore)

- "How we compare flats" is one page again: each rule appears once, with a score graph for the two sample
  flats and map pictures (public/how-we-compare). It covers the current methods: similar sales on a map,
  the net gain, towns by bus, the backup stop, all three driving rankings, five schools per ring, and
  what isn't scored. "Where the data comes from" is gone, with its links on the homepage and Help page.
  Its sample figures must match demo/fixtures.ts; how-we-compare.test.tsx checks them. Web only.

## 2026-12-27 15:35:00 +08:00 (Asia/Singapore)

- A comparison is now three steps in a bar under the logo (priorities and trips, flats, comparison), with
  the loading page before the comparison. Each step can be opened from the others, and "Next" at the
  bottom of the page is the one way forward. Going back and forward never starts a check: only a flat with
  no results does, and only that flat is checked. The other flats keep their results.
- All trips are edited in step 1. A saved trip keeps its times unless its place, day, time or way of
  travel changes, and `POST /sessions/{id}/trips/time-missing` times only the trips without an answer.
  Priorities picked on the comparison are saved, so step 1 shows the same ones.
- `GET /sessions/{id}` returns `check_state` for each flat and the `active_job`, so a running check is
  picked up again after leaving the page. Deploy the API and the enrichment worker first, then the web.
  No migration.

## 2026-12-27 14:35:00 +08:00 (Asia/Singapore)

- Every comparison now measures both public transport and driving. "Mostly public transport" had skipped
  driving, so the Driving section said "We haven't measured this drive yet", and "Mostly driving" had
  skipped public transport. Deploy the enrichment worker as well as the API. An older comparison needs
  its measuring run again.

## 2026-12-27 14:05:00 +08:00 (Asia/Singapore)

- The Driving connectivity priority now averages all three driving rankings (nearest major road, peak
  hour, next nearest major road), as the comparison table already did. It had counted only the nearest
  major road, so the best match could disagree with the table. API first, then the web. No `publish`.

## 2026-12-27 15:00:00 +08:00 (Asia/Singapore)

- Nearest stop: choosing a stop in the list, or its number on the map, draws the line from the flat
  to that stop, zooms in on it and gives its walk and wait, as Nearby amenities does.

## 2026-12-27 14:30:00 +08:00 (Asia/Singapore)

- The pop-up for "Towns reachable with one bus change" is one plain paragraph, without the yellow
  highlight, which had broken onto its own line.

## 2026-12-27 13:55:00 +08:00 (Asia/Singapore)

- The homepage's "What the listing doesn't tell you" is now six short cards. Nearby amenities and
  School access are new. Each card has one figure per sample flat and opens its section of the sample
  comparison. Five show a picture of that section's map (public/homepage-cards), and Investment
  potential draws a graph of the net gain by the year the flat is sold. The drawn bus, train and road
  scenes, the sales list and the sliders are gone from the homepage. Web only.

## 2026-12-27 13:45:00 +08:00 (Asia/Singapore)

- The first sample flat is now Blk 470 Segar Road (4-room, 74 years of lease) instead of Blk 214
  Bishan Street 23, so the two samples differ on every factor: Segar wins price, size, lease and net
  gain (+$24,800 against -$121,600), and Blk 206 Serangoon Central wins transport, driving, amenities
  and schools. Used on the homepage, the sample comparison and the walkthrough. Its sales, roads,
  peak delays and schools are real; the asking price is made up. The sample school is now Yangzheng Primary.
- The homepage card shows the net gain.

## 2026-12-27 13:30:00 +08:00 (Asia/Singapore)

- A bus that the usual trip only changes to later can now be the backup (`measurements-v8`). It had
  been counted as one of the usual stop's buses, which gave some blocks a slower backup. Needs
  `reextract --write` and `publish`, as below.

## 2026-12-27 13:15:00 +08:00 (Asia/Singapore)

- The comparison page lists only buses that call at a stop. A trip to a station that changes bus had
  also shown the second bus at the first stop, such as 163 at stop 53241.

## 2026-12-27 12:45:00 +08:00 (Asia/Singapore)

- "Backup bus stop / MRT station" no longer counts the same buses at the next stop as a backup. Two
  stops served by one bus had looked independent, because a corridor's id includes its stop. The
  ranking and the comparison page now also compare bus numbers with every bus at the usual stop, on
  bus trips and on the bus to a station (`measurements-v7`). No new routing requests.
- `python -m app.jobs.location_benchmarks reextract` works out stored measurements again from the
  saved payloads. Rankings are hidden until a version is published with the new rule, so run
  `reextract --write` and `publish` just before moving traffic to the new API.

## 2026-12-27 09:15:00 +08:00 (Asia/Singapore)

- The Investment potential priority now ranks by net gain in dollars, the same figure as the table,
  instead of the flat's change in value. Losing $200,000 scores 0, breaking even 50 and making
  $200,000 100. It always uses the listed price and the card's starting choices. The API works it
  out in `apps/api/app/engines/future_value.py`; deploy the API before the web.
- The break-even price moved into its own dropdown, "How we got the break-even price", with the sum.
- "Nearest stop" shows every stop the ranking looks at on the map and in the list, numbered the same
  way: the 8 closest bus stops within a 10-minute walk, and stations within 20 minutes.
- Pop-ups with a single paragraph have their white background back.

## 2026-12-27 08:55:00 +08:00 (Asia/Singapore)

- "Market estimate" is now called "Value for money", as a section and as a priority. The estimate
  itself is still called our market estimate. Code names (`FAIR_PRICE`, `fair_price`) stay.
- Investment potential shows the buyer's own money instead of the graph: what you put in, what you
  get back, and the sum. How long you stay, market growth, loan interest, loan length and the agent
  fee can be changed, and so can each flat's asking price, for this section only. The break-even
  price is the most a buyer can pay and still get back what they put in. "How we got the sale price" opens and closes. The sums are in
  `apps/web/src/lib/purchase.ts`.
- New names, for the priorities, sections and guides: "Public transport connectivity", "Driving connectivity", "School access" and
  "Remaining lease" (was "Lease left").
- "Value for money" replaces "Price vs budget" as a priority. Comparisons saved with the old one
  open with Value for money in its place and are ranked again on the page. The API still accepts and
  scores `AFFORDABILITY`. The budget still shows how far each flat is over or under it.
- The comparison table's "Gain after 10 years" is now "Net gain", in dollars, from the choices
  Investment potential starts with. Green is a gain and red is a loss.
- "How the flats compare for schools" is gone. A chosen school we can't find by name is now a note
  in the Schools section.

## 2026-12-27 08:40:00 +08:00 (Asia/Singapore)

- "Your trips" shows the route as well as the time: every way to get there with its steps, and the
  picked one on a map with train, bus and car icons. Each trip is by public transport or by car,
  and only that way is timed. Routes come from the OneMap and Mapbox answers already used for the
  time, so there are no extra requests, and are saved with it (migration 016). Trips timed before
  this are asked once more when they are next timed. Run the migration and deploy the API before the web.
- "Check a place" is gone, as "Your trips" answers the same question. Its data file now only holds
  the HDB blocks' positions (`apps/web/src/data/hdb-blocks.json`, built by `data_pipeline/build_hdb_blocks.py`).
- The note about the ranking under Investment potential is gone.

## 2026-12-27 02:35:00 +08:00 (Asia/Singapore)

- "Your trips" on the comparison page: add up to five places, change a trip's day
  or time, and remove one. Only that trip is timed again, with one OneMap and one
  Mapbox request for each flat, and times from the last 14 days are reused.
  New API routes: `POST`, `PUT` and `DELETE` on `/sessions/{id}/trips`. Deploy the
  API before the web.
- Editing the priorities keeps the trips added on the comparison page.
- Each similar sale shows its floor area beside its floors.
- The bus counts are called "Towns reachable via direct buses" and "Towns reachable with one bus change",
  so the places they count are towns instead of areas, everywhere on the site.
- In the Investment potential graph, "Market value with lease decay" sits next to its
  line and above the asking price (`lib/graph-labels.ts`).
- The "i" on each stop, bus and driving measure is one short paragraph. List titles no longer
  repeat the flat's address.
- "How the estimate was made" is gone from Market estimate, with the code only it used.
- "Feedback" beside "Save this comparison" opens the rating pop-up.
- The meaning of slow, middle and fast growth is in an "i" on the slider.

## 2026-12-27 01:15:00 +08:00 (Asia/Singapore)

- "Towns reachable via direct buses" and "Towns reachable with one bus change" now count the same 37 towns,
  all the HDB towns plus places such as Orchard and Changi Airport, from the same stops and within the same time, so the count with a change
  can never be lower than the direct one. Every HDB block was checked. Both have
  the 30, 45, 60 or 90 min choice, are ranked for each time, and the 60 min counts
  are used in the public transport score. Publish the benchmarks before the web.
- Tapping a town under "Towns reachable via direct buses" shows each bus, its last stop and the time.
- "Nearest major road" and "Peak hour" have an "i" that explains them.
- "Towns reachable with one bus change" draws a coloured line to every town, like
  "Towns reachable via direct buses". Tapping a town shows both buses and where to change.
- A school the buyer chose is marked with a yellow star.
- The boxes behind bus numbers fit the number.
- "Fair price" is now called "Market estimate" everywhere on the site.
- The market estimate bar shows its own prices: asking at the yellow dot, the
  likely range at the ends and the estimate at the line.
- Investment potential draws each flat's value as a graph over 15 years, with the
  asking price as a dashed line and the part lost to lease decay shaded. Two
  bars and a sentence set market growth against the lease, to explain a loss.
  The note below says which years slow, middle and fast come from, and why.
- Bus lines no longer draw a knot where a bus turns into a side road and back.
- `backup_roads paths` fills in the usual drives that were saved without a path.

## 2026-12-26 18:30:00 +08:00 (Asia/Singapore)

- Nearby amenities can read its places from the database (`amenity_datasets`),
  with family clinics and main-chain supermarkets from Google Places. Until
  `AMENITY_DATA_TOKEN` is set on the API and the web app, the page keeps using
  the OpenStreetMap file in the repository. Needs migration 015.

## 2026-12-26 17:30:00 +08:00 (Asia/Singapore)

- Direct buses: the list shows each place with its bus numbers. Tapping a place
  shows each bus's last stop, and only those buses on the map.
- Towns with one bus change: the map now shows 32 towns, the buses to
  take and where to change, for trips of up to 30, 45, 60 or 90 min. Each time is
  ranked against every HDB block (`apps/web/scripts/rank-bus-areas.mjs`).
- The public transport score now uses the 60 min count of those towns instead of
  the older count of bus route groups. Publish the benchmarks before the web.
- Train accessibility: choose rides of up to 15, 30 or 45 min. A key on the map
  and an "i" explain the coloured and faded stations. Blocks are still ranked on
  30 min.
- Investment potential answers two questions for each flat. "How might the home's
  value change?" starts from our fair price estimate. "How would my purchase do?"
  starts from the asking price. Only the first counts in the ranking. Each has an
  "i" that explains it. The lease row names the years until you sell and shows
  the lease today and then, with an arrow between them.
- On the map, the usual drive to a major road is dark green and the backup blue.

## 2026-12-26 12:25:00 +08:00 (Asia/Singapore)

- Driving: the next nearest major road now has to be reached by a genuinely
  different path that avoids at least a third of the usual drive. It can be the
  same road by another path. Blocks with none say "No backup available" and
  rank last.
- "Nearest stop", "Towns reachable via direct buses", "Towns reachable with one bus change", "Backup bus
  stop / MRT station" and "Next nearest major road" have an "i" that explains how
  each is worked out.
- The sample comparison uses the measured drives of its two blocks.

## 2026-12-26 12:15:00 +08:00 (Asia/Singapore)

- Driving: the third measure is now the extra time to the next nearest major
  road, instead of a backup route. It comes from drives already saved, so it
  needs no new requests. It is not counted in the driving priority. Deploy the
  API and publish the benchmarks before the web.
- Bus stops show their codes, and each stop lists its buses once, as numbers
  with a bus icon.
- Shorter list headings for similar sales and nearby amenities.

## 2026-12-26 11:48:02 +08:00 (Asia/Singapore)

- The "Fair price" section has a shorter name, and its similar sales can be
  sorted by most recent or by highest price.
- With three or more flats, results between the best and the weakest are amber
  instead of black, on every line, card and trip.

## 2026-12-26 11:30:38 +08:00 (Asia/Singapore)

- The comparison page now has a map in every section, with the flats as cards
  along the top. Choosing a flat opens its full list beside one map, in every
  section. It works for two, three or four flats.
- Fair price: every similar sale in one list, on a 3D map that shows the floors
  each one sold on. If the flat's floor is blank, its whole block is marked.
- Public transport: the nearest stops, direct buses, towns reachable with one
  bus change, a train map of the whole network, and the backup stop. Driving:
  the nearest major road, the morning peak and a different route.
- Nearby amenities covers shopping, healthcare and parks, by walking, public
  transport or driving. Schools have their own section, with rings at 1 km and
  2 km. The private Istana grounds are no longer listed as a park.
- The maps come from our own files (`apps/web/public/map-tiles/` and
  `apps/web/src/data/map-network.json`), built by
  `data_pipeline/build_map_tiles.py` and `build_comparison_maps.py`. No map
  provider is called and no ranking changes. OneMap's map pictures are gone.
- The sample comparison uses real buses, roads, schools and places.

## 2026-12-26 00:40:00 +08:00 (Asia/Singapore)

- The comparison page has a new "Nearby amenities" section. For each flat it
  shows a map and a list of the six nearest schools, shops, healthcare or
  parks, with walking times. It does not affect the ranking.
- The places and walks for every HDB block are built by
  `data_pipeline/build_nearby_amenities.py` into
  `apps/web/src/data/nearby-amenities.json`, from the MOE school list and an
  OpenStreetMap extract. The map pictures load live from OneMap.

## 2026-12-26 00:30:00 +08:00 (Asia/Singapore)

- Investment potential is now measured against our fair price estimate instead
  of the asking price, so it shows only market growth and the shorter lease.
  Overpaying was counted both here and in Fair price.
- The Investment potential priority now scores 0 for no gain and 100 for a 20%
  gain after 10 years (it was a 10% loss to a 25% gain).
- Removed the "Price you'd pay" box and the "Price you pay" row from the card.
- The saved-place search can use Google Places. It checks stored answers first,
  then asks Google and stores the result, and uses OneMap if Google is off,
  fails, finds nothing or reaches its monthly cap. It stays off until
  `PLACES_ENDPOINTS_ENABLED=true`. Needs migration 014.
- The search starts at three characters instead of two.
- Listing addresses are located from our own HDB block registry. OneMap is asked
  only for a block that is not in it.

## 2026-12-25 19:30:00 +08:00 (Asia/Singapore)

- The second sample flat is now Blk 206 Serangoon Central (58 years of lease
  left) instead of Blk 11 Holland Drive (47 years), so the demo and sample
  comparison show investment potential after 10 years for both flats.

## 2026-12-25 19:10:00 +08:00 (Asia/Singapore)

- The public transport card has a new "Check a place" part. Pick a place, such
  as Orchard, to compare how many direct buses go there from each flat and how
  long the MRT takes. Places can be added from a list of 34 and removed.
- The routes behind it are built by `data_pipeline/build_check_a_place.py` into
  `apps/web/src/data/check-a-place.json`. Re-run it after refreshing the LTA,
  rail or HDB block data.
- Removed "How each flat was measured" from the public transport and driving
  cards.
- When none of the flats has a Singapore ranking, those cards now say so in one
  line instead of showing the old score breakdowns.

## 2026-12-25 15:20:00 +08:00 (Asia/Singapore)

- The fair price model keeps loading after the calendar month changes. It now
  checks only the sales it was trained on, so sales from the month it was built
  in no longer switch it off when the next month starts.

## 2026-12-25 15:10:00 +08:00 (Asia/Singapore)

- Refreshed the HDB resale records from data.gov.sg to December 2026 (247,694
  sales, up from 236,719), which adds sale history for 61 more blocks.
- HDB's shortened street names (BT, NTH, STH, C'WEALTH and similar) now match
  the full names used by listings when looking up a block's own sales, so fair
  price and lease use same-block evidence for over 1,100 blocks that were
  missed before.
- Added tests that every residential HDB block has its details and can be
  found from a listing address.

## 2026-10-16 02:05:00 +08:00 (Asia/Singapore)

- Added block-level location features: listings are linked to a stable HDB
  block (registry from HDB Property Information, all 10,817 residential blocks
  geocoded with OneMap) and Public Transport / driving results are calculated
  once per block and reused across units.
- Added a OneMap routing provider. Public Transport and baseline major-road
  access (now a baseline, not AM-peak, driving time) use OneMap; Google is
  kept only for route flexibility and estimated peak-hour delay on
  shortlisted homes.
- Added versioned Singapore/town "Better than X% of HDB blocks" comparisons
  for six approved measurements, a free backfill job that cannot call Google,
  and a `LOCATION_BENCHMARK_DISPLAY` switch (default `shadow`). Parking,
  route flexibility and peak-hour delay are evidence only. See
  docs/location-benchmarks.md.

## 2026-10-05 17:25:50 +08:00 (Asia/Singapore)

- Rebuilt the Docker web image from the current source so the interactive demo
  and demo listing routes are included. Resolved the React production-build
  lint errors in the demo state transitions. Verified the homepage, demo
  listing, demo walkthrough, saved session, and API readiness routes return
  HTTP 200.

## 2026-10-05 17:03:16 +08:00 (Asia/Singapore)

- Recovered the local Docker environment after the Mac data volume became full
  and Docker's Linux disk reported write failures. Cleared the npm download
  cache, restarted Docker Desktop, stopped a stale non-Docker Next.js process
  holding port 3000, and started the full Compose stack successfully.

## 2026-10-05 03:23:12 +08:00 (Asia/Singapore)

- Changed the configured Smart Paste Gemini model to `gemini-3.5-flash-lite`
  after the previous model returned temporary high-demand `503` responses.
  Recreated the Docker API and worker and confirmed a live schema-valid
  extraction of synthetic property data.

## 2026-10-05 02:50:17 +08:00 (Asia/Singapore)

- Fixed Gemini Smart Paste structured-output validation by routing Gemini through
  Google's native JSON Schema API and normalizing the schema for its supported
  subset. Kept Groq and other OpenAI-compatible provider paths intact, added
  safe schema-validation diagnostics, and updated setup guidance.
- Rebuilt the Docker API and worker; readiness is healthy. The end-to-end smoke
  call reached Gemini but could not complete because Google's API returned a
  temporary `503 UNAVAILABLE` high-demand response.

## 2026-10-05 02:36:12 +08:00 (Asia/Singapore)

- Enabled the configured Gemini provider in the local Docker API and worker by
  rebuilding their images. Verified a live `gemini-3.8-flash` chat completion
  returned `OK`; the Gemini key value is intentionally not recorded.

## 2026-10-05 00:51:11 +08:00 (Asia/Singapore)

- Made the homepage evaluation-category selector interactive for Public
  transport, Driving, Fair price, and Schools. Each selection now updates the
  self-check steps, NearHome summary, comparison prompts, and category-specific
  caveat. Rebuilt the Docker web container successfully.

## 2026-10-05 00:43:59 +08:00 (Asia/Singapore)

- Refreshed the NearHome frontend with a field-atlas visual system: bundled
  Instrument Serif, Source Sans 3, and IBM Plex Mono fonts; warm paper and grid
  backgrounds; pine and vermilion colors; updated shared cards, forms, and
  navigation styling.
- Reworked the homepage hero into an editorial introduction beside the product
  comparison preview, with responsive layout and entrance motion.
- Rebuilt the Docker web container; homepage and font asset returned HTTP 200,
  and API readiness returned HTTP 200.
