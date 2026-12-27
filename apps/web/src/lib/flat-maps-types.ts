import type { LonLat } from "@/lib/polyline";

/* What /api/maps answers. Lines and dots are encoded polylines, to keep the answer small. */

/** A direct bus to an area. */
export interface AreaBus {
  number: string;
  /** With the walk and the wait. */
  minutes: number;
  /** Where it ends up, or where a loop turns back. */
  end: string;
  /** The road it takes to the area. */
  line: string;
}

/** One bus on a trip: where you get off, and the road it takes there. */
export interface BusLeg { bus: string; to: string; at: LonLat; line: string }

/** One of the areas we check, and how to get there by bus. */
export interface BusTrip {
  name: string;
  at: LonLat;
  /** Minutes on foot, when it is close enough to walk. It then has no buses. */
  walk: number | null;
  /** Every direct bus, quickest first. */
  buses: AreaBus[];
  /** On one bus, then with one change if that is quicker or the only way. Minutes include the walk and the waits. */
  ways: Array<{ minutes: number; legs: BusLeg[] }>;
}

/** One way into the public transport network. */
export interface EntryWay {
  kind: "stop" | "station";
  /** A bus stop code or a station name. */
  id: string;
  walk: number;
  wait: number;
  minutes: number;
  /** The ranking's effort figure, which decides the order. */
  cost: number;
  buses: string[];
  /** The buses, bus corridor or train lines it depends on. */
  lines: string[];
}

export interface TransportFlat {
  at: LonLat;
  trips: BusTrip[];
  ways: EntryWay[];
  spots: Record<string, { at: LonLat; name: string }>;
  station: string;
  /** Minutes and changes to every station from `station`. */
  trains: Record<string, [number, number]>;
}

export interface DrivingRoute {
  key: string;
  name: string;
  at: LonLat;
  line: string;
  minutes: number;
}

export interface DrivingFlat {
  at: LonLat;
  routes: DrivingRoute[];
}

export interface SchoolsFlat {
  at: LonLat;
  /** Closest first, with straight-line metres. */
  schools: Array<{ name: string; kind: string; at: LonLat; metres: number }>;
}

export interface BlockShape {
  id: number;
  floors: number;
  /** The outline, then any courtyards. */
  rings: string[];
}

export interface SalesFlat {
  at: LonLat;
  own: number | null;
  /** The building each sale was in, in the order asked; null when it isn't on the map. */
  sales: Array<number | null>;
  blocks: BlockShape[];
  around: BlockShape[];
}
