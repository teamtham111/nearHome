import type { AreaBus, BusLeg, BusTrip } from "@/lib/flat-maps-types";
import { busLine, servicesByStop, stops, type BusService } from "@/lib/map-network";
import { encodeLine, metresBetween, type LonLat } from "@/lib/polyline";

/*
 * Which areas a flat reaches by bus, changing once at most. Server only.
 * scripts/rank-bus-areas.mjs runs this for every HDB block to make data/bus-area-ranks.json: run it again
 * after changing anything here or refreshing the bus data.
 */

/**
 * Every HDB town and estate, each at its main bus and train hub, and the other places people often travel to. The
 * Central Area is split into Bugis, Chinatown, City Hall and Raffles Place. Jurong West's hub is Boon Lay, Bukit
 * Timah's is Beauty World and Geylang's is Aljunied; Bukit Merah and Tengah are at their bus interchanges.
 */
export const AREAS: Array<[string, LonLat]> = [
  ["Ang Mo Kio", [103.84956, 1.36993]], ["Bedok", [103.92998, 1.32398]], ["Bishan", [103.85006, 1.35102]],
  ["Bugis", [103.85561, 1.30026]], ["Bukit Batok", [103.74957, 1.34903]], ["Bukit Merah", [103.81722, 1.2821]],
  ["Bukit Panjang", [103.76119, 1.37956]], ["Bukit Timah", [103.77575, 1.3409]], ["Buona Vista", [103.79036, 1.30628]],
  ["Changi Airport", [103.98788, 1.35748]], ["Chinatown", [103.84314, 1.28396]], ["Choa Chu Kang", [103.74408, 1.38537]],
  ["City Hall", [103.85254, 1.29299]], ["Clementi", [103.76519, 1.31512]], ["Geylang", [103.88291, 1.31643]],
  ["HarbourFront", [103.82056, 1.26531]], ["Hougang", [103.89226, 1.37033]], ["Jurong East", [103.74237, 1.33303]],
  ["Jurong West", [103.70606, 1.3386]], ["Kallang", [103.87139, 1.31149]], ["Marine Parade", [103.90498, 1.30261]],
  ["Novena", [103.84383, 1.32044]], ["Orchard", [103.83225, 1.30398]], ["Pasir Ris", [103.94928, 1.37304]],
  ["Paya Lebar", [103.89226, 1.31725]], ["Punggol", [103.90207, 1.40455]], ["Queenstown", [103.80608, 1.29455]],
  ["Raffles Place", [103.85146, 1.28393]], ["Sembawang", [103.82005, 1.44905]], ["Sengkang", [103.89548, 1.39169]],
  ["Serangoon", [103.87107, 1.35105]], ["Tampines", [103.94514, 1.3533]], ["Tengah", [103.73597, 1.3627]],
  ["Tiong Bahru", [103.827, 1.28619]], ["Toa Payoh", [103.8475, 1.33263]], ["Woodlands", [103.78607, 1.43682]],
  ["Yishun", [103.83501, 1.42944]],
];

const BUS_KMH = 17;
/** Straight-line distance to a realistic road or walk. */
const DETOUR = 1.3;
const WALK_SPEED = 80;
const AREA_METRES = 400;
/** Flats this close to an area walk there. */
export const NEARBY_WALK = 15;
export const MAX_TRIP = 90;

const walkTo = (a: LonLat, b: LonLat) => (metresBetween(a, b) * DETOUR) / WALK_SPEED;
/** The usual wait is half the time between buses at the morning peak. */
const waitFor = (service: BusService) => (service.peak ? (service.peak[0] + service.peak[1]) / 4 : null);

const cache = <K extends object, V>(make: (key: K) => V) => {
  const known = new WeakMap<K, V>();
  return (key: K) => { if (!known.has(key)) known.set(key, make(key)); return known.get(key)!; };
};

/** Minutes from a bus's first stop to each of its stops. */
const clock = cache((service: BusService) => {
  let km = 0;
  return service.stops.map((code, index) => {
    const [here, before] = [stops().get(code), stops().get(service.stops[index - 1])];
    const [now, last] = [service.km[index], service.km[index - 1]];
    if (index) km += now != null && last != null && now >= last ? now - last : here && before ? (metresBetween(here.at, before.at) * DETOUR) / 1000 : 0;
    return (km / BUS_KMH) * 60;
  });
});

interface Ride { service: BusService; from: number; to: number }
interface Onward extends Ride { minutes: number }

let stopAreas: Map<string, number> | null = null;
/** The area each stop is in, by its place in AREAS. */
function areaOfStop(code: string) {
  if (!stopAreas) {
    stopAreas = new Map();
    for (const stop of stops().values()) {
      let best = AREA_METRES;
      AREAS.forEach(([, at], index) => { const away = metresBetween(stop.at, at); if (away <= best) { best = away; stopAreas!.set(stop.code, index); } });
    }
  }
  return stopAreas.get(code);
}

/** For each stop on a bus's route, the soonest later stop in each area. */
const ahead = cache((service: BusService) => {
  const next: Array<Map<number, number>> = [];
  let later = new Map<number, number>();
  for (let index = service.stops.length - 1; index >= 0; index -= 1) {
    next[index] = later;
    const area = areaOfStop(service.stops[index]);
    if (area !== undefined) later = new Map(later).set(area, index);
  }
  return next;
});

/** Every bus from a stop to each area ahead of it, with the wait. */
function ridesFrom(code: string) {
  return (servicesByStop().get(code) ?? []).flatMap(([service, from]) => {
    const wait = waitFor(service);
    return wait === null ? [] : [...ahead(service)[from]].map(([area, to]) => ({ area, ride: { service, from, to, minutes: wait + clock(service)[to] - clock(service)[from] } }));
  });
}

const onwards = new Map<string, Map<number, Onward>>();
/** The quickest single bus from a stop to each area, with the wait. */
function onwardFrom(code: string) {
  let best = onwards.get(code);
  if (!best) {
    onwards.set(code, (best = new Map()));
    for (const { area, ride } of ridesFrom(code)) if (ride.minutes < (best.get(area)?.minutes ?? Infinity)) best.set(area, ride);
  }
  return best;
}

interface Found { minutes: number; rides: Ride[] }
/** `buses` are all the direct buses, each at its quickest, and `direct` is the quickest of them. */
export interface AreaReach { name: string; at: LonLat; walk: number | null; buses: Onward[]; direct: Found | null; change: Found | null }

/** The quickest trip to each area from these stops: on one bus, and with a change at the stop where you get off. */
export function areasReached(home: LonLat, board: string[]): AreaReach[] {
  const direct = AREAS.map(() => new Map<string, Onward>());
  const change = new Map<number, Found>();
  // The soonest you can be at each stop on one bus.
  const soonest = new Map<string, { minutes: number; ride: Ride }>();
  for (const code of board) {
    const stop = stops().get(code);
    if (!stop) continue;
    const walk = walkTo(home, stop.at);
    for (const { area, ride } of ridesFrom(code)) {
      const minutes = walk + ride.minutes;
      if (minutes <= MAX_TRIP && minutes < (direct[area].get(ride.service.number)?.minutes ?? Infinity)) direct[area].set(ride.service.number, { ...ride, minutes });
    }
    for (const [service, from] of servicesByStop().get(code) ?? []) {
      const wait = waitFor(service);
      if (wait === null) continue;
      for (let to = from + 1; to < service.stops.length; to += 1) {
        const minutes = walk + wait + clock(service)[to] - clock(service)[from];
        if (minutes < (soonest.get(service.stops[to])?.minutes ?? Infinity)) soonest.set(service.stops[to], { minutes, ride: { service, from, to } });
      }
    }
  }
  for (const [code, first] of soonest) {
    for (const [area, ride] of onwardFrom(code)) {
      const minutes = first.minutes + ride.minutes;
      if (ride.service.number !== first.ride.service.number && minutes <= MAX_TRIP && minutes < (change.get(area)?.minutes ?? Infinity)) change.set(area, { minutes, rides: [first.ride, ride] });
    }
  }
  return AREAS.map(([name, at], index) => {
    const walk = walkTo(home, at);
    const buses = [...direct[index].values()].sort((a, b) => a.minutes - b.minutes);
    return { name, at, walk: walk <= NEARBY_WALK ? walk : null, buses, direct: buses[0] ? { minutes: buses[0].minutes, rides: [buses[0]] } : null, change: change.get(index) ?? null };
  });
}

/** How many areas are within this many minutes, on foot or by bus. Allowing a change only ever adds to the direct count. */
export const countWithin = (reach: AreaReach[], limit: number, changes: 0 | 1) => reach.filter(({ walk, direct, change }) => walk !== null || [direct, changes ? change : null].some((found) => found && Math.round(found.minutes) <= limit)).length;

/** The trips as the map needs them. A change slower than the direct bus is left out. `busEnd` says where a bus ends up, from its remaining stops. */
export function busTrips(home: LonLat, board: string[], stopName: (code: string) => string, busEnd: (stops: string[]) => string): BusTrip[] {
  const leg = ({ service, from, to }: Ride): BusLeg => ({ bus: service.number, to: stopName(service.stops[to]), at: stops().get(service.stops[to])!.at, line: encodeLine(busLine(service.stops.slice(from, to + 1))) });
  const trip = (found: Found | null) => found && { minutes: Math.round(found.minutes), legs: found.rides.map(leg) };
  const areaBus = ({ service, from, to, minutes }: Onward): AreaBus => ({ number: service.number, minutes: Math.round(minutes), end: busEnd(service.stops.slice(from + 1)), line: encodeLine(busLine(service.stops.slice(from, to + 1))) });
  return areasReached(home, board).map(({ name, at, walk, buses, direct, change }) => ({
    name, at, walk: walk === null ? null : Math.max(1, Math.round(walk)),
    buses: walk !== null ? [] : buses.map(areaBus),
    ways: walk !== null ? [] : [trip(direct), !direct || (change && change.minutes < direct.minutes) ? trip(change) : null].flatMap((way) => way ?? []),
  }));
}
