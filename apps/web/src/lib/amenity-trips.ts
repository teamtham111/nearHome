import { WALK_DETOUR, stopName, walkMinutes } from "@/lib/flat-maps";
import { busLine, drivesFrom, nearestJunction, services, stationNamed, stations, stops, trainRides, type BusService, type Station, type TrainRide } from "@/lib/map-network";
import { AMENITY_GROUPS, MODE_LIMITS, WALK_SPEED, amenityGroup, type Amenity, type AmenityData, type AmenityGroup, type FlatAmenities, type Leg, type TravelMode } from "@/lib/nearby-amenities";
import { encodeLine, metresBetween, type LonLat } from "@/lib/polyline";

/*
 * Estimates of how long each flat takes to reach shops, healthcare and parks. Server only.
 * Public transport is on foot, by one bus, or by train with at most one bus to the station. Driving has no traffic or parking.
 */

const BUS_KMH = 17;
const MAX_STOP_WALK = 10;
const MAX_STATION_WALK = 20;
/** Getting into the station and waiting for a train, then out again. */
const STATION_IN = 3;
const STATION_OUT = 1;
const STATIONS_TRIED = 6;
/** The furthest a place can be from the last stop or station, in straight-line metres. */
const FROM_STOP = 500;
const FROM_STATION = 900;
const BUS_TO_STATION = 350;

const whole = (minutes: number) => Math.max(1, Math.round(minutes));
const flip = ([lat, lon]: [number, number]): LonLat => [lon, lat];
/** Straight-line degrees that are surely further than this, to skip most distance sums. */
const beyond = (a: LonLat, b: LonLat, metres: number) => Math.abs(a[1] - b[1]) * 110_000 > metres || Math.abs(a[0] - b[0]) * 110_000 > metres;

/** A type of place to list separately, so a trip by bus or car doesn't list only the ten nearest supermarkets. */
function listedKind(place: AmenityData["places"][number]): string {
  if (place.kind === "Park") {
    const hectares = Number((place.detail.match(/(?<!under )\b[\d.,]+(?= ha)/)?.[0] ?? "0").replace(",", ""));
    return hectares >= 10 ? "Large park" : "Park";
  }
  return place.kind;
}

type Found = { place: AmenityData["places"][number]; at: LonLat; minutes: number; legs: () => Leg[] };

function summary(found: Found[]): FlatAmenities["groups"][AmenityGroup] {
  const sorted = [...found].sort((a, b) => a.minutes - b.minutes);
  const kinds = new Map<string, Found[]>();
  for (const item of sorted) {
    const kind = listedKind(item.place);
    kinds.set(kind, [...(kinds.get(kind) ?? []), item]);
  }
  const each = kinds.size <= 2 ? 3 : 2;
  const list = [...kinds].flatMap(([kind, items]) => items.slice(0, each).map((item) => ({ kind, item }))).sort((a, b) => a.item.minutes - b.item.minutes);
  return {
    within: sorted.length,
    all: encodeLine(sorted.map((item) => item.at)),
    list: list.map(({ kind, item }): Amenity => ({
      name: item.place.name, kind, detail: item.place.detail, at: item.at, minutes: whole(item.minutes), legs: item.legs(),
    })),
  };
}

function byGroup(data: AmenityData, home: LonLat, reach: (at: LonLat, place: AmenityData["places"][number]) => { minutes: number; legs: () => Leg[] } | null): FlatAmenities {
  const found = Object.fromEntries(AMENITY_GROUPS.map((group) => [group, [] as Found[]])) as Record<AmenityGroup, Found[]>;
  for (const place of data.places) {
    const group = amenityGroup(place.kind);
    if (!group) continue;
    const at = flip(place.at);
    const trip = reach(at, place);
    if (trip) found[group].push({ place, at, ...trip });
  }
  return { at: home, groups: Object.fromEntries(AMENITY_GROUPS.map((group) => [group, summary(found[group])])) as FlatAmenities["groups"] };
}

function onFoot(data: AmenityData, home: LonLat, near: Array<[number, Array<[number, number]>]>): FlatAmenities {
  return {
    at: home,
    groups: Object.fromEntries(AMENITY_GROUPS.map((group, index) => {
      const [within, nearest] = near[index + 1];
      const list = nearest.map(([id, metres]): Amenity => {
        const { name, kind, detail, at } = data.places[id];
        return { name, kind, detail, at: flip(at), metres, minutes: whole(metres / WALK_SPEED) };
      });
      // With nothing in reach, the list still shows what's nearest.
      return [group, { within, list: within ? list.slice(0, within) : list }];
    })) as FlatAmenities["groups"],
  };
}

function byCar(data: AmenityData, home: LonLat): FlatAmenities {
  const start = nearestJunction(home);
  const drives = start === null ? null : drivesFrom(start, MODE_LIMITS.drive * 60);
  return byGroup(data, home, (at) => {
    const end = drives && nearestJunction(at);
    if (!drives || end === null || !Number.isFinite(drives.seconds[end])) return null;
    return { minutes: drives.seconds[end] / 60, legs: () => [{ kind: "drive", line: encodeLine(drives.line(end)), text: "drive" }] };
  });
}

interface BusRide { minutes: number; service: BusService; from: number; to: number }
interface TrainTrip { minutes: number; from: Station; busTo: string | null; ride: TrainRide }

function byTransit(data: AmenityData, home: LonLat, walks: Map<string, number>): FlatAmenities {
  const limit = MODE_LIMITS.transit;

  // The quickest single bus to every stop: the walk, half the time between buses, then the ride.
  const rides = new Map<string, BusRide>();
  for (const service of services()) {
    if (!service.peak && !service.every) continue;
    const wait = (service.every ?? (service.peak![0] + service.peak![1]) / 2) / 2;
    service.stops.forEach((code, from) => {
      const stop = stops().get(code);
      const start = service.km[from];
      if (!stop || start === null || beyond(home, stop.at, (MAX_STOP_WALK * WALK_SPEED) / WALK_DETOUR)) return;
      const walk = walkMinutes(home, stop.at);
      if (walk > MAX_STOP_WALK) return;
      for (let to = from + 1; to < service.stops.length; to += 1) {
        const end = service.km[to];
        if (end === null || !stops().has(service.stops[to])) continue;
        const minutes = walk + wait + (Math.max(0, end - start) / BUS_KMH) * 60;
        if (minutes >= limit) break;
        if (minutes < (rides.get(service.stops[to])?.minutes ?? Infinity)) rides.set(service.stops[to], { minutes, service, from, to });
      }
    });
  }
  const busStops = [...rides].map(([code, ride]) => ({ code, at: stops().get(code)!.at, minutes: ride.minutes }));

  // The quickest way into each station, then every station the train reaches from the best few.
  const entries = stations().map((station) => {
    const walk = walkMinutes(home, station.at);
    let best = { station, minutes: walk <= MAX_STATION_WALK ? walk : Infinity, busTo: null as string | null };
    for (const stop of busStops) {
      if (beyond(stop.at, station.at, BUS_TO_STATION) || metresBetween(stop.at, station.at) > BUS_TO_STATION) continue;
      const minutes = stop.minutes + walkMinutes(stop.at, station.at);
      if (minutes < best.minutes) best = { station, minutes, busTo: stop.code };
    }
    return best;
  }).filter((entry) => entry.minutes < limit).sort((a, b) => a.minutes - b.minutes).slice(0, STATIONS_TRIED);
  const trains = new Map<string, TrainTrip>();
  for (const entry of entries) {
    for (const [name, ride] of trainRides(entry.station)) {
      const minutes = entry.minutes + STATION_IN + ride.minutes + STATION_OUT;
      if (name !== entry.station.name && minutes < limit && minutes < (trains.get(name)?.minutes ?? Infinity)) trains.set(name, { minutes, from: entry.station, busTo: entry.busTo, ride });
    }
  }
  const trainStops = [...trains].map(([name, trip]) => ({ name, at: stationNamed(name)!.at, minutes: trip.minutes }));

  const walkLeg = (from: LonLat, to: LonLat, where = ""): Leg => ({ kind: "walk", line: encodeLine([from, to]), text: `walk ${whole(walkMinutes(from, to))} min${where}` });
  const busLegs = (code: string): Leg[] => {
    const ride = rides.get(code)!;
    const codes = ride.service.stops.slice(ride.from, ride.to + 1);
    return [walkLeg(home, stops().get(codes[0])!.at), { kind: "bus", line: encodeLine(busLine(codes)), text: `bus ${ride.service.number} to ${stopName(stops().get(code)!)}` }];
  };
  const trainLegs = (name: string): Leg[] => {
    const trip = trains.get(name)!;
    const { changes, path } = trip.ride;
    const from = trip.busTo ? stops().get(trip.busTo)!.at : home;
    return [
      ...(trip.busTo ? busLegs(trip.busTo) : []),
      walkLeg(from, trip.from.at, ` to ${trip.from.name} station`),
      { kind: "train", line: encodeLine(path.map((stop) => stationNamed(stop)!.at)), text: `train to ${name}${changes ? `, ${changes} change${changes > 1 ? "s" : ""}` : ""}` },
    ];
  };

  return byGroup(data, home, (at, place) => {
    let minutes = Math.max(walkMinutes(home, at), walks.get(`${place.name} ${place.at}`) ?? 0);
    let legs = (): Leg[] => [{ kind: "walk", line: encodeLine([home, at]), text: "walk all the way" }];
    for (const stop of busStops) {
      if (stop.minutes >= minutes || beyond(stop.at, at, FROM_STOP) || metresBetween(stop.at, at) > FROM_STOP) continue;
      const total = stop.minutes + walkMinutes(stop.at, at);
      if (total < minutes) { minutes = total; legs = () => [...busLegs(stop.code), walkLeg(stop.at, at)]; }
    }
    for (const stop of trainStops) {
      if (stop.minutes >= minutes || beyond(stop.at, at, FROM_STATION) || metresBetween(stop.at, at) > FROM_STATION) continue;
      const total = stop.minutes + walkMinutes(stop.at, at);
      if (total < minutes) { minutes = total; legs = () => [...trainLegs(stop.name), walkLeg(stop.at, at)]; }
    }
    return minutes <= limit ? { minutes, legs } : null;
  });
}

export function flatAmenities(data: AmenityData, block: { at: [number, number]; near: Array<[number, Array<[number, number]>]> }, mode: TravelMode): FlatAmenities {
  const home = flip(block.at);
  if (mode === "walk") return onFoot(data, home, block.near);
  if (mode === "drive") return byCar(data, home);
  // Where the walk along real paths is known, trust it over the straight-line estimate.
  const walks = new Map(block.near.flatMap(([, near]) => near.map(([id, metres]) => [`${data.places[id].name} ${data.places[id].at}`, metres / WALK_SPEED] as const)));
  return byTransit(data, home, walks);
}
