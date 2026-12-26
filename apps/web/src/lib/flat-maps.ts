import { directCorridors, sharedInterval, stopsReached } from "@/lib/bus-corridors";
import { hdbBlock } from "@/lib/check-a-place";
import type { DrivingFlat, DrivingRoute, EntryWay, SalesFlat, SchoolsFlat, TransportFlat } from "@/lib/flat-maps-types";
import { buildings, busLine, drivesFrom, nearestJunction, pathSeconds, stationNamed, stations, stops, trainRides, type BusStop, type Station } from "@/lib/map-network";
import type { AmenityData } from "@/lib/nearby-amenities";
import { encodeLine, metresBetween, type LonLat } from "@/lib/polyline";

/** Straight-line distance to a realistic walk, and walking speed in metres a minute. */
export const WALK_DETOUR = 1.3;
export const WALK_SPEED = 80;
export const walkMinutes = (a: LonLat, b: LonLat) => (metresBetween(a, b) * WALK_DETOUR) / WALK_SPEED;

const COVERAGE_WALK_METRES = 400;
const MAX_STOP_WALK = 10;
const MAX_STATION_WALK = 20;
const STATION_ENTRY = 2;
const MAX_WAIT = 10;

const WORDS: Record<string, string> = {
  Aft: "after", Bef: "before", Opp: "opposite", "S'goon": "Serangoon", Stn: "station", Int: "interchange", Ter: "terminal", Hosp: "Hospital", Ctr: "Centre", Cplx: "Complex",
  Pk: "Park", Sch: "School", Nth: "North", Sth: "South", Ctrl: "Central", Gdn: "Garden", Gdns: "Gardens", Upp: "Upper", Lor: "Lorong", Bt: "Bukit", Jln: "Jalan", Ave: "Avenue", Rd: "Road", St: "Street", Dr: "Drive", Cres: "Crescent",
};
const inFull = (text: string) => text.split(" ").map((word) => WORDS[word] ?? word).join(" ");
export const stopName = (stop: BusStop) => inFull(stop.name.replace(/\bSt\. /g, "Saint "));

const nearest = (at: LonLat, from: Station[]) => from.reduce((best, station) => (metresBetween(station.at, at) < metresBetween(best.at, at) ? station : best));

/** What people call the area around a stop: its interchange, the MRT station nearby, or the road. */
function areaOf(stop: BusStop): string {
  const terminal = stop.name.match(/^(.*) (?:Int|Ter)$/)?.[1];
  if (terminal) return inFull(terminal.replace(/ Ctrl$/, ""));
  const station = nearest(stop.at, stations().filter((s) => !s.lrtOnly));
  return metresBetween(station.at, stop.at) <= 1500 ? station.name : inFull(stop.road).replace(/ Avenue \d+$/, "");
}

const listed = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names[0]}, ${names[1]} and ${names.length - 2} more`);

const byNumber = (a: { number: string }, b: { number: string }) => a.number.localeCompare(b.number, "en", { numeric: true });

function busAreas(home: LonLat, corridors: ReturnType<typeof directCorridors>): TransportFlat["areas"] {
  const areas = corridors.map((group) => {
    const longest = new Map<string, (typeof group)[number]>();
    for (const ride of group) {
      const known = longest.get(ride.service.number);
      if (!known || ride.stops.length > known.stops.length) longest.set(ride.service.number, ride);
    }
    const buses = [...longest.values()].map((ride) => {
      const placed = ride.stops.flatMap((code) => stops().get(code) ?? []);
      const away = (stop: BusStop) => metresBetween(stop.at, home);
      const furthest = placed.reduce((far, stop) => (away(stop) > away(far) ? stop : far));
      const last = placed[placed.length - 1];
      // A loop comes back near the flat, so name the place where it turns back.
      const tip = away(last) < 1500 && away(furthest) >= 1500 ? furthest : last;
      return { number: ride.service.number, every: ride.service.every, partDay: ride.service.partDay, to: areaOf(tip), tip: tip.at, km: away(tip) / 1000, line: encodeLine(busLine(ride.stops)) };
    }).sort(byNumber);
    const ends = new Map<string, number>();
    for (const bus of buses) ends.set(bus.to, (ends.get(bus.to) ?? 0) + 1);
    const order = [...ends].sort((a, b) => b[1] - a[1] || Math.max(...buses.filter((bus) => bus.to === b[0]).map((bus) => bus.km)) - Math.max(...buses.filter((bus) => bus.to === a[0]).map((bus) => bus.km)));
    return { name: listed(order.map(([name]) => name)), buses };
  });
  // Two groups can end at the same place by different roads: tell them apart by a bus.
  const names = areas.map((area) => area.name);
  return areas
    .map((area) => (names.filter((name) => name === area.name).length > 1 ? { ...area, name: `${area.name} (bus ${area.buses[0].number})` } : area))
    .sort((a, b) => b.buses.length - a.buses.length || a.name.localeCompare(b.name));
}

/** Ways into the network, costed the way the ranking does it: walking counts 1.25 times and waiting 1.5 times. */
function estimatedWays(home: LonLat): EntryWay[] {
  const ways: EntryWay[] = [];
  for (const stop of stops().values()) {
    const walk = walkMinutes(home, stop.at);
    if (walk > MAX_STOP_WALK) continue;
    for (const group of directCorridors([stop.code])) {
      const interval = sharedInterval(group.map((ride) => ride.service))!;
      const wait = Math.min((interval[0] + interval[1]) / 4, MAX_WAIT);
const buses = [...new Set(group.map((ride) => ride.service.number))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
      ways.push({ kind: "stop", id: stop.code, walk, wait, minutes: walk + wait, cost: walk * 1.25 + wait * 1.5, buses, lines: buses.map((bus) => `bus:${bus}`) });
    }
  }
  for (const station of stations()) {
    const walk = walkMinutes(home, station.at);
    if (walk <= MAX_STATION_WALK) ways.push({ kind: "station", id: station.name, walk, wait: STATION_ENTRY, minutes: walk + STATION_ENTRY, cost: walk * 1.25 + STATION_ENTRY, buses: [], lines: station.codes.map((code) => `line:${code.replace(/\d+$/, "")}`) });
  }
  return ways.sort((a, b) => a.cost - b.cost);
}

const dots = (codes: Iterable<string>) => encodeLine([...codes].flatMap((code) => { const at = stops().get(code)?.at; return at ? [at] : []; }).sort((a, b) => a[0] - b[0] || a[1] - b[1]));

export interface TransportQuery {
  /** Bus stops the ranking measured within 400 m, when it has. */
  stops?: string[];
  /** The station the ranking starts train rides from, when it has one. */
  station?: string;
}

export function transportFlat(home: LonLat, query: TransportQuery = {}): TransportFlat {
  const near = [...stops().values()].filter((stop) => metresBetween(stop.at, home) <= 1100);
  const board = query.stops ?? near.filter((stop) => metresBetween(stop.at, home) * WALK_DETOUR <= COVERAGE_WALK_METRES).map((stop) => stop.code);
  const corridors = directCorridors(board);
  const reached = stopsReached(corridors);
  const station = (query.station && stationNamed(query.station)) || nearest(home, stations());
  return {
    at: home,
    areas: busAreas(home, corridors),
    direct: dots(reached.direct),
    change: dots(reached.change),
    directCount: reached.direct.size,
    changeCount: reached.change.size,
    ways: estimatedWays(home),
    spots: {
      ...Object.fromEntries(near.map((stop) => [stop.code, { at: stop.at, name: stopName(stop) }])),
      ...Object.fromEntries(stations().filter((s) => metresBetween(s.at, home) <= 6000).map((s) => [s.name, { at: s.at, name: s.name }])),
    },
    station: station.name,
    trains: Object.fromEntries([...trainRides(station)].map(([name, ride]) => [name, [Math.round(ride.minutes * 10) / 10, ride.changes]])),
  };
}

/* ---------------------------------------------------------------- driving */

/** The places the ranking measures peak delay and other routes to. Matches FLEX_CONFIG in route_flexibility_osm.py. */
const SET_DESTINATIONS: Array<{ key: string; name: string; at: LonLat }> = [
  { key: "CBD (Raffles Place)", name: "Raffles Place", at: [103.8514, 1.284] },
  { key: "Jurong East", name: "Jurong East", at: [103.7436, 1.3331] },
  { key: "Tampines", name: "Tampines", at: [103.9437, 1.3541] },
];
const MAX_DRIVE_SECONDS = 90 * 60;
/** The ranking's own rules: an other route shares under half its time with the usual one and takes at most 1.3 times as long. */
const MAX_SHARED = 0.5;
const MAX_LONGER = 1.3;

function driveTo(start: number, usual: ReturnType<typeof drivesFrom>, to: { key: string; name: string; at: LonLat }): DrivingRoute | null {
  const end = nearestJunction(to.at);
  if (end === null || !Number.isFinite(usual.seconds[end])) return null;
  const steps = pathSeconds(usual.path(end));
  const taken = new Set(steps.map((step) => step.road));
  const total = steps.reduce((sum, step) => sum + step.seconds, 0);
  let other: DrivingRoute["other"] = null;
  for (const penalty of [1.3, 1.7, 2.5, 4]) {
    const drives = drivesFrom(start, MAX_DRIVE_SECONDS, (a, b) => (taken.has(a < b ? `${a} ${b}` : `${b} ${a}`) ? penalty : 1));
    const way = pathSeconds(drives.path(end));
    const seconds = way.reduce((sum, step) => sum + step.seconds, 0);
    const shared = way.filter((step) => taken.has(step.road)).reduce((sum, step) => sum + step.seconds, 0);
    if (seconds > total * MAX_LONGER) break;
    if (shared <= seconds * MAX_SHARED) { other = { line: encodeLine(drives.line(end)), minutes: seconds / 60 }; break; }
  }
  return { key: to.key, name: to.name, at: to.at, line: encodeLine(usual.line(end)), minutes: total / 60, other };
}

export interface DrivingQuery {
  /** The major road the ranking chose, when it has. */
  road?: { name: string; at: LonLat };
}

export function drivingFlat(home: LonLat, query: DrivingQuery = {}): DrivingFlat {
  const start = nearestJunction(home);
  if (start === null) return { at: home, routes: [] };
  const usual = drivesFrom(start, MAX_DRIVE_SECONDS);
  const places = [...(query.road ? [{ key: "road", ...query.road }] : []), ...SET_DESTINATIONS];
  return { at: home, routes: places.flatMap((place) => driveTo(start, usual, place) ?? []) };
}

/* ---------------------------------------------------------------- schools */

/** Schools a little past the 2 km ring are sent too, for flats whose measured distances round differently. */
const SCHOOLS_WITHIN = 2100;
const NOT_SCHOOLS = new Set(["Supermarket", "Mall", "Clinic", "Polyclinic", "Hospital", "Park"]);

export const schoolKey = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Every school near the flat, closest first, and any the buyer chose however far away. */
export function schoolsFlat(home: LonLat, places: AmenityData["places"], chosen: string[]): SchoolsFlat {
  const wanted = new Set(chosen.map(schoolKey));
  const schools = places.filter((place) => !NOT_SCHOOLS.has(place.kind)).flatMap(({ name, kind, at: [lat, lon] }) => {
    const metres = Math.round(metresBetween(home, [lon, lat]));
    return metres <= SCHOOLS_WITHIN || wanted.has(schoolKey(name)) ? [{ name, kind, at: [lon, lat] as LonLat, metres }] : [];
  });
  return { at: home, schools: schools.sort((a, b) => a.metres - b.metres) };
}

/* ------------------------------------------------------------------ sales */

/** How far around the sales the neighbouring blocks are drawn. */
const AROUND_METRES = 260;

export function salesFlat(home: LonLat, address: string, sales: Array<{ block: string; street: string }>): SalesFlat {
  const { all, byBlock } = buildings();
  const find = (text: string) => {
    const parsed = hdbBlock(text);
    return (parsed && byBlock.get(`${parsed.block}|${parsed.street}`)) ?? null;
  };
  const own = find(address);
  const sold = sales.map((sale) => find(`${sale.block} ${sale.street}`));
  const used = new Map([own, ...sold].flatMap((building) => (building ? [[building.id, building] as const] : [])));
  const near = all.filter((building) => !used.has(building.id) && [...used.values()].some((block) => metresBetween(block.at, building.at) < AROUND_METRES));
  return {
    at: home,
    own: own?.id ?? null,
    sales: sold.map((building) => building?.id ?? null),
    blocks: [...used.values()].map(({ id, floors, rings }) => ({ id, floors, rings })),
    around: near.map(({ id, floors, rings }) => ({ id, floors, rings })),
  };
}
