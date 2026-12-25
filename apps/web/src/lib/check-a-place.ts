import type { ModelRollupData } from "@/lib/api";

/** Straight-line distance to a realistic walk, and walking speed in metres a minute. */
const WALK_DETOUR = 1.3;
const WALK_SPEED = 80;
const MAX_STOP_WALK = 10;
const MAX_STATION_WALK = 30;
const MAX_FLATS = 5;

/** The data file built by data_pipeline/build_check_a_place.py. */
export interface PlaceNetwork {
  places: Array<{ name: string; known_for: string; at: [number, number] }>;
  /** Each ride is [place index, bus number, ride minutes, minutes between buses at the morning peak]. */
  stops: Record<string, { at: [number, number]; rides: Array<[number, string, number, number | null]> }>;
  stations: Record<string, [number, number]>;
  /** Per station, [minutes, changes] to each place in order, or null when there is no train there. */
  trains: Record<string, Array<[number, number] | null>>;
  blocks: Record<string, Record<string, [number, number]>>;
  postal: Record<string, string>;
}

export interface DirectBus {
  number: string;
  walk: number;
  ride: number;
  every: number | null;
}

export type TrainTrip =
  | { status: "available"; minutes: number; changes: number; station: string; walkOnly: boolean }
  | { status: "no_station_at_place" }
  | { status: "no_station_near_flat" };

export interface PlaceTrip {
  /** Minutes on foot, when the place's own station is within a 10-minute walk. */
  walk: number | null;
  buses: DirectBus[];
  train: TrainTrip;
}

/** Walks already measured for a flat, in minutes: stops by code, stations by name. */
export interface MeasuredWalks {
  stops: Record<string, number>;
  stations: Record<string, number>;
}

export interface FlatQuery {
  address: string;
  walks?: MeasuredWalks;
}

export interface PlaceAnswers {
  places: Array<{ name: string; known_for: string }>;
  /** One entry per flat asked about, in order; null when the block isn't in the HDB register. */
  flats: Array<PlaceTrip[] | null>;
}

export { MAX_FLATS };

// Mirrors apps/api/app/utils/hdb_address.py, which wrote the keys in the data file.
const STREET_WORDS: Record<string, string> = {
  AVE: "AVENUE", AV: "AVENUE", RD: "ROAD", DR: "DRIVE", ST: "STREET", CTRL: "CENTRAL", CRES: "CRESCENT", CL: "CLOSE",
  JLN: "JALAN", LOR: "LORONG", LN: "LANE", PL: "PLACE", TER: "TERRACE", UPP: "UPPER", BT: "BUKIT", KG: "KAMPONG",
  TG: "TANJONG", NTH: "NORTH", STH: "SOUTH", CWEALTH: "COMMONWEALTH", MKT: "MARKET", PK: "PARK", HTS: "HEIGHTS",
  GDNS: "GARDENS", CTR: "CENTRE", SQ: "SQUARE", BLVD: "BOULEVARD", HWY: "HIGHWAY", WK: "WALK",
};

/** The block number and full street name in an HDB address, or null. */
export function hdbBlock(address: string): { block: string; street: string } | null {
  const tokens = address
    .normalize("NFKC")
    .toUpperCase()
    .replace(/['\u2018\u2019\u02bc\u02bb`]/g, "")
    .replace(/[^A-Z0-9\- ]/g, " ")
    .trim()
    .split(/\s+/);
  if (tokens[0] === "BLK" || tokens[0] === "BLOCK") tokens.shift();
  if (!tokens.length || !/^(\d+[A-Z]?|\d+-[A-Z])$/.test(tokens[0])) return null;
  let block = (tokens.shift() as string).replace("-", "");
  if (/^[A-Z]$/.test(tokens[0] ?? "")) block += tokens.shift();
  const street = tokens
    .filter((token) => token !== "SINGAPORE" && !/^\d{6}$/.test(token))
    .map((token) => STREET_WORDS[token] ?? token);
  // No street name starts with "Street", so a leading ST is "Saint".
  if (street.length > 1 && street[0] === "STREET") street[0] = "SAINT";
  return street.length ? { block, street: street.join(" ") } : null;
}

export function locateBlock(network: PlaceNetwork, address: string): [number, number] | null {
  const parsed = hdbBlock(address);
  const exact = parsed && network.blocks[parsed.street]?.[parsed.block];
  if (exact) return exact;
  const postal = address.match(/\b\d{6}\b/)?.[0];
  const [block, street] = (postal && network.postal[postal]?.split("|")) || [];
  return (street && network.blocks[street]?.[block]) || null;
}

function walkMinutes([lat1, lon1]: [number, number], [lat2, lon2]: [number, number]) {
  const rad = Math.PI / 180;
  const x = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return (12_742_000 * Math.asin(Math.sqrt(x)) * WALK_DETOUR) / WALK_SPEED;
}

const whole = (minutes: number) => Math.max(1, Math.round(minutes));

/** Every place from one flat: the buses that go there without a change, and the quickest train. */
export function placeTrips(network: PlaceNetwork, home: [number, number], walks?: MeasuredWalks): PlaceTrip[] {
  const buses = network.places.map(() => new Map<string, DirectBus>());
  for (const [code, stop] of Object.entries(network.stops)) {
    const walk = whole(walks?.stops[code] ?? walkMinutes(home, stop.at));
    if (walk > MAX_STOP_WALK) continue;
    for (const [place, number, ride, every] of stop.rides) {
      const known = buses[place].get(number);
      if (!known || walk + ride < known.walk + known.ride) buses[place].set(number, { number, walk, ride, every });
    }
  }
  const stationWalks = Object.entries(network.stations)
    .map(([name, at]) => ({ name, walk: walks?.stations[name] ?? walkMinutes(home, at) }))
    .filter((station) => station.walk <= MAX_STATION_WALK);

  return network.places.map((place, index) => {
    const own = stationWalks.find((station) => station.name === place.name);
    let train: TrainTrip = { status: network.stations[place.name] ? "no_station_near_flat" : "no_station_at_place" };
    for (const station of stationWalks) {
      const ride = network.trains[station.name]?.[index];
      if (!ride) continue;
      const minutes = whole(station.walk + ride[0]);
      if (train.status !== "available" || minutes < train.minutes || (minutes === train.minutes && ride[1] < train.changes)) {
        train = { status: "available", minutes, changes: ride[1], station: station.name, walkOnly: station.name === place.name };
      }
    }
    return {
      walk: own && whole(own.walk) <= MAX_STOP_WALK ? whole(own.walk) : null,
      buses: [...buses[index].values()].sort((a, b) => a.walk + a.ride - b.walk - b.ride || a.number.localeCompare(b.number, "en", { numeric: true })),
      train,
    };
  });
}

export function answerPlaces(network: PlaceNetwork, flats: FlatQuery[]): PlaceAnswers {
  return {
    places: network.places.map(({ name, known_for }) => ({ name, known_for })),
    flats: flats.map((flat) => {
      const home = locateBlock(network, flat.address);
      return home && placeTrips(network, home, flat.walks);
    }),
  };
}

/** The walks the public transport result already measured, so both parts of the card agree. */
export function measuredWalks(rollup: ModelRollupData | undefined): MeasuredWalks {
  const walks: MeasuredWalks = { stops: {}, stations: {} };
  const value = rollup?.components?.find((component) => component.name === "access")?.value as Record<string, unknown> | null | undefined;
  const rows = (key: string) => (Array.isArray(value?.[key]) ? value[key] as Array<Record<string, unknown>> : []);
  const isWalk = (minutes: unknown): minutes is number => typeof minutes === "number" && Number.isFinite(minutes) && minutes >= 0 && minutes <= 120;
  for (const row of rows("walkable_bus_stops")) {
    if (typeof row.bus_stop_code === "string" && isWalk(row.walk_minutes)) walks.stops[row.bus_stop_code] = row.walk_minutes;
  }
  for (const row of rows("practical_rail_entries")) {
    if (row.access_mode === "direct_walk" && typeof row.station_name === "string" && isWalk(row.walk_minutes)) walks.stations[row.station_name] = row.walk_minutes;
  }
  return walks;
}

export async function fetchPlaceAnswers(flats: FlatQuery[], signal?: AbortSignal): Promise<PlaceAnswers> {
  const response = await fetch("/api/places", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ flats }),
    signal,
  });
  if (!response.ok) throw new Error("The bus and MRT times could not be loaded.");
  return response.json() as Promise<PlaceAnswers>;
}
