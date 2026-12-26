// Counts the areas every HDB block reaches by bus, changing once at most, and saves how each count ranks.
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

const homes = Object.values(blocks).flatMap((street) => Object.values(street)).map(([lat, lon]) => [lon, lat]);
const tally = Object.fromEntries(TRIP_LIMITS.map((limit) => [limit, Array(AREAS.length + 1).fill(0)]));
for (const home of homes) {
  const reach = areasReached(home, tripStops(home));
  for (const limit of TRIP_LIMITS) tally[limit][countWithin(reach, limit)] += 1;
}
// For each count of areas: the share of other blocks that reach fewer.
const betterThan = Object.fromEntries(TRIP_LIMITS.map((limit) => {
  let fewer = 0;
  return [limit, tally[limit].map((blocksHere) => { const pct = Math.floor((100 * fewer) / (homes.length - 1)); fewer += blocksHere; return Math.min(100, pct); })];
}));
writeFileSync(at("../src/data/bus-area-ranks.json"), `${JSON.stringify({ blocks: homes.length, betterThan })}\n`);
console.log(homes.length, "blocks", tally);
await vite.close();
