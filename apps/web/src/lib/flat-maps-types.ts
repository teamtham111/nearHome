import type { LonLat } from "@/lib/polyline";

/* What /api/maps answers. Lines and dots are encoded polylines, to keep the answer small. */

export interface AreaBus {
  number: string;
  every: number | null;
  partDay: boolean;
  /** The area this bus takes you to, and where its line is labelled. */
  to: string;
  /** Its last stop. */
  end: string;
  /** Whether it turns back at `to` and ends near the flat. */
  loop: boolean;
  tip: LonLat;
  km: number;
  line: string;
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
  areas: Array<{ name: string; buses: AreaBus[] }>;
  direct: string;
  change: string;
  directCount: number;
  changeCount: number;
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
