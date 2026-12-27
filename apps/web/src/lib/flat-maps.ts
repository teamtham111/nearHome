import { directCorridors, sharedInterval } from "@/lib/bus-corridors";
import { busTrips } from "@/lib/bus-trips";
import { hdbBlock } from "@/lib/hdb-blocks";
import type { DrivingFlat, DrivingRoute, EntryWay, SalesFlat, SchoolsFlat, TransportFlat } from "@/lib/flat-maps-types";
import { buildings, drivesFrom, nearestJunction, stationNamed, stations, stops, trainRides, type BusStop, type Station } from "@/lib/map-network";
import type { AmenityData } from "@/lib/nearby-amenities";
import { encodeLine, metresBetween, type LonLat } from "@/lib/polyline";

/** Straight-line distance to a realistic walk, and walking speed in metres a minute. */
export const WALK_DETOUR = 1.3;
export const WALK_SPEED = 80;
export const walkMinutes = (a: LonLat, b: LonLat) => (metresBetween(a, b) * WALK_DETOUR) / WALK_SPEED;

const MAX_STOP_WALK = 10;
/** The ranking looks at the 8 closest stops within 800 metres. Matches transport_config.py. */
const MAX_STOPS = 8;
const STOP_SEARCH_METRES = 800;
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

/** Where a bus ends up, from the stops left on its route. A plain stop also says which area it is in. */
function busEnd(home: LonLat, codes: string[]): string {
  const placed = codes.flatMap((code) => stops().get(code) ?? []);
  const away = (stop: BusStop) => metresBetween(stop.at, home);
  const furthest = placed.reduce((far, stop) => (away(stop) > away(far) ? stop : far));
  const last = placed[placed.length - 1];
  const end = stopName(last);
  // A loop comes back near the flat, so name the place where it turns back.
  if (away(last) < 1500 && away(furthest) >= 1500) return `${areaOf(furthest)}, then back to ${end}`;
  const text = / (interchange|terminal)$/.test(end) || end.includes(areaOf(last)) ? end : `${end}, ${areaOf(last)}`;
  return text[0].toUpperCase() + text.slice(1);
}

/** Ways into the network, costed the way the ranking does it: walking counts 1.25 times and waiting 1.5 times. */
function estimatedWays(home: LonLat): EntryWay[] {
  const ways: EntryWay[] = [];
  const closest = stopsNear(home, STOP_SEARCH_METRES).sort((a, b) => metresBetween(a.at, home) - metresBetween(b.at, home)).slice(0, MAX_STOPS);
  for (const stop of closest) {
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

const stopsNear = (home: LonLat, metres: number) => [...stops().values()].filter((stop) => metresBetween(stop.at, home) <= metres);
/** Bus trips start from the same stops as "Check a place", so the two agree on which buses are direct. */
export const tripStops = (home: LonLat) => stopsNear(home, (MAX_STOP_WALK * WALK_SPEED) / WALK_DETOUR).map((stop) => stop.code);

export interface TransportQuery {
  /** The station the ranking starts train rides from, when it has one. */
  station?: string;
}

export function transportFlat(home: LonLat, query: TransportQuery = {}): TransportFlat {
  const near = stopsNear(home, 1100);
  const station = (query.station && stationNamed(query.station)) || nearest(home, stations());
  return {
    at: home,
    trips: busTrips(home, tripStops(home), (code) => stopName(stops().get(code)!), (codes) => busEnd(home, codes)),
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

/** The places the ranking measures peak delay to. Matches FLEX_CONFIG in route_flexibility_osm.py. */
const SET_DESTINATIONS: Array<{ key: string; name: string; at: LonLat }> = [
  { key: "CBD (Raffles Place)", name: "Raffles Place", at: [103.8514, 1.284] },
  { key: "Jurong East", name: "Jurong East", at: [103.7436, 1.3331] },
  { key: "Tampines", name: "Tampines", at: [103.9437, 1.3541] },
];
const MAX_DRIVE_SECONDS = 90 * 60;

function driveTo(usual: ReturnType<typeof drivesFrom>, to: { key: string; name: string; at: LonLat }): DrivingRoute | null {
  const end = nearestJunction(to.at);
  if (end === null || !Number.isFinite(usual.seconds[end])) return null;
  return { ...to, line: encodeLine(usual.line(end)), minutes: usual.seconds[end] / 60 };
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
  return { at: home, routes: places.flatMap((place) => driveTo(usual, place) ?? []) };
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
