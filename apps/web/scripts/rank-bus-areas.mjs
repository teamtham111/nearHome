// Counts the areas every HDB block reaches by bus, changing once at most, and saves how each count ranks.
// The 60 min counts also go to the API, which ranks and scores them (measurements.py).
// Run it after changing src/lib/bus-trips.ts or refreshing the bus data: node scripts/rank-bus-areas.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const vite = await createServer({ configFile: false, root: at(".."), resolve: { alias: { "@": at("../src") } }, server: { middlewareMode: true }, appType: "custom", optimizeDeps: { noDiscovery: true } });
const { AREAS, areasReached, countWithin } = await vite.ssrLoadModule("/src/lib/bus-trips.ts");
const { tripStops } = await vite.ssrLoadModule("/src/lib/flat-maps.ts");
const { TRIP_LIMITS } = await vite.ssrLoadModule("/src/lib/bus-area-ranks.ts");
const { blocks } = JSON.parse(readFileSync(at("../src/data/check-a-place.json"), "utf8"));

const homes = Object.entries(blocks).flatMap(([street, numbers]) => Object.entries(numbers).map(([number, [lat, lon]]) => ({ key: `${number}|${street}`, home: [lon, lat] })));
const scored = {};
const tally = Object.fromEntries(TRIP_LIMITS.map((limit) => [limit, Array(AREAS.length + 1).fill(0)]));
for (const { key, home } of homes) {
  const reach = areasReached(home, tripStops(home));
  for (const limit of TRIP_LIMITS) tally[limit][countWithin(reach, limit)] += 1;
  scored[key] = countWithin(reach, 60);
}
// For each count of areas: the share of other blocks that reach fewer.
const betterThan = Object.fromEntries(TRIP_LIMITS.map((limit) => {
  let fewer = 0;
  return [limit, tally[limit].map((blocksHere) => { const pct = Math.floor((100 * fewer) / (homes.length - 1)); fewer += blocksHere; return Math.min(100, pct); })];
}));
writeFileSync(at("../src/data/bus-area-ranks.json"), `${JSON.stringify({ blocks: homes.length, betterThan })}\n`);
writeFileSync(at("../../../data_pipeline/fixtures/bus_area_counts.json"), `${JSON.stringify({ limit_minutes: 60, areas: AREAS.length, blocks: scored })}\n`);
console.log(homes.length, "blocks", tally);
await vite.close();
