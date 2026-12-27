import raw from "@/data/map-network.json";
import { decodeLine, metresBetween, type LonLat } from "@/lib/polyline";

/*
 * Everything the comparison page's maps are worked out from, built by data_pipeline/build_comparison_maps.py.
 * Server only: the file is about 3 MB. It is unpacked once, on first use.
 */

export interface BusStop { code: string; at: LonLat; road: string; name: string }
export interface BusService {
  number: string;
  direction: number;
  /** Shortest and longest scheduled minutes between buses in the morning peak. */
  peak: [number, number] | null;
  /** Average minutes between buses over the day, and whether it only runs for part of it. */
  every: number | null;
  partDay: boolean;
  stops: string[];
  /** Distance from the first stop, where LTA gives it. */
  km: Array<number | null>;
}
export interface Station { name: string; at: LonLat; codes: string[]; lrtOnly: boolean }

const rows = (text: string) => text.split("\n");
const once = <T,>(make: () => T) => {
  let made: { value: T } | null = null;
  return () => (made ??= { value: make() }).value;
};

/* ------------------------------------------------------------------ buses */

export const stops = once(() => {
  const all = new Map<string, BusStop>();
  for (const row of rows(raw.stops)) {
    const [code, at] = row.split(" ", 2);
    const [road, name] = row.slice(code.length + at.length + 2).split("|");
    all.set(code, { code, at: decodeLine(at)[0], road, name });
  }
  return all;
});

export const services = once(() => rows(raw.services).map((row): BusService => {
  const [number, direction, peak, every, ride] = row.split(" ");
  const bounds = peak.split("-").map(Number);
  const calls = ride.split(",").map((call) => call.split(":"));
  return {
    number,
    direction: Number(direction),
    peak: peak ? [bounds[0], bounds[1]] : null,
    every: every ? parseInt(every, 10) : null,
    partDay: every.endsWith("*"),
    stops: calls.map(([code]) => code),
    km: calls.map(([, tenths]) => (tenths === "" ? null : Number(tenths) / 10)),
  };
}));

/** Every service that calls at a stop, with where on its route the stop comes first. */
export const servicesByStop = once(() => {
  const byStop = new Map<string, Array<[BusService, number]>>();
  for (const service of services()) {
    service.stops.forEach((code, index) => {
      if (service.stops.indexOf(code) !== index) return;
      const list = byStop.get(code);
      if (list) list.push([service, index]);
      else byStop.set(code, [[service, index]]);
    });
  }
  return byStop;
});

const hops = once(() => new Map(rows(raw.hops).map((row) => {
  const [from, to, line] = row.split(" ");
  return [`${from} ${to}`, line] as const;
})));

/** How long a detour off the road and back can be and still be left out of a bus's line. */
const SPUR_METRES = 800;

/** Drops short trips into a side road and back to the same point, which would draw as a knot. */
function withoutSpurs(line: LonLat[]): LonLat[] {
  const kept: LonLat[] = [];
  for (const at of line) {
    let back = kept.length - 1;
    let metres = back >= 0 ? metresBetween(kept[back], at) : 0;
    while (back >= 0 && metres <= SPUR_METRES && (kept[back][0] !== at[0] || kept[back][1] !== at[1])) {
      if (back > 0) metres += metresBetween(kept[back - 1], kept[back]);
      back -= 1;
    }
    if (back >= 0 && metres <= SPUR_METRES) kept.length = back + 1;
    else kept.push(at);
  }
  return kept;
}

/** The roads a bus follows through these stops. */
export function busLine(codes: string[]): LonLat[] {
  const placed = codes.filter((code) => stops().has(code));
  const line: LonLat[] = placed.length ? [stops().get(placed[0])!.at] : [];
  for (let i = 1; i < placed.length; i += 1) {
    const hop = hops().get(`${placed[i - 1]} ${placed[i]}`);
    line.push(...(hop ? decodeLine(hop) : [stops().get(placed[i])!.at]));
  }
  return withoutSpurs(line);
}

/* ----------------------------------------------------------------- trains */

const rail = once(() => {
  const stations = rows(raw.stations).map((row): Station => {
    const [codes, at] = row.split(" ", 2);
    const list = codes.split(",");
    return { name: row.slice(codes.length + at.length + 2), at: decodeLine(at)[0], codes: list, lrtOnly: list.every((code) => /^(BP|S[EWT]|P[EWT])/.test(code)) };
  });
  const tracks = new Map<string, Array<[string, number, number]>>();
  for (const row of rows(raw.tracks)) {
    const [a, b, minutes, change] = row.split(" ");
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!tracks.has(from)) tracks.set(from, []);
      tracks.get(from)!.push([to, Number(minutes), Number(change)]);
    }
  }
  return { stations, tracks, byName: new Map(stations.map((s) => [s.name, s])), byCode: new Map(stations.flatMap((s) => s.codes.map((code) => [code, s] as const))) };
});

export const stations = () => rail().stations;
export const stationNamed = (name: string) => rail().byName.get(name) ?? null;

export interface TrainRide { minutes: number; changes: number; path: string[] }

/** The quickest train to every station, by name. The starting station itself takes no time. */
export function trainRides(from: Station): Map<string, TrainRide> {
  const best = new Map<string, TrainRide>();
  const seen = new Set<string>();
  const open: Array<{ code: string; minutes: number; changes: number; path: string[] }> = from.codes.map((code) => ({ code, minutes: 0, changes: 0, path: [from.name] }));
  while (open.length) {
    let pick = 0;
    for (let i = 1; i < open.length; i += 1) {
      if (open[i].minutes < open[pick].minutes || (open[i].minutes === open[pick].minutes && open[i].changes < open[pick].changes)) pick = i;
    }
    const [here] = open.splice(pick, 1);
    if (seen.has(here.code)) continue;
    seen.add(here.code);
    const name = rail().byCode.get(here.code)?.name;
    if (name && !best.has(name)) best.set(name, { minutes: here.minutes, changes: here.changes, path: here.path });
    for (const [to, minutes, change] of rail().tracks.get(here.code) ?? []) {
      if (seen.has(to)) continue;
      const next = rail().byCode.get(to)?.name;
      open.push({ code: to, minutes: here.minutes + minutes, changes: here.changes + change, path: next && next !== here.path.at(-1) ? [...here.path, next] : here.path });
    }
  }
  return best;
}

/* ---------------------------------------------------------------- driving */

interface Road { to: number; seconds: number; bends: string; backwards: boolean }

const roads = once(() => {
  const at = decodeLine(raw.junctions);
  const out: Road[][] = at.map(() => []);
  for (const row of rows(raw.roads)) {
    const [from, to, seconds, back, bends] = row.split(" ");
    out[Number(from)].push({ to: Number(to), seconds: Number(seconds), bends, backwards: false });
    if (back) out[Number(to)].push({ to: Number(from), seconds: Number(back), bends, backwards: true });
  }
  const cells = new Map<string, number[]>();
  at.forEach(([lon, lat], index) => {
    if (raw.streets[index] !== "1") return; // no trip starts or ends in the middle of an expressway
    const key = `${Math.floor(lon * 500)} ${Math.floor(lat * 500)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(index);
  });
  return { at, out, cells };
});

/** The street junction nearest to a point, or null when none is within a few hundred metres. */
export function nearestJunction(point: LonLat): number | null {
  const { at, cells } = roads();
  let best: number | null = null;
  let distance = Infinity;
  for (let i = -1; i <= 1; i += 1) {
    for (let j = -1; j <= 1; j += 1) {
      for (const index of cells.get(`${Math.floor(point[0] * 500) + i} ${Math.floor(point[1] * 500) + j}`) ?? []) {
        const away = metresBetween(at[index], point);
        if (away < distance) { best = index; distance = away; }
      }
    }
  }
  return best;
}

export interface Drives {
  /** Seconds to each junction; Infinity where the search didn't reach. */
  seconds: Float64Array;
  line: (to: number) => LonLat[];
}

/** The quickest drives from a junction without traffic. */
export function drivesFrom(start: number, maxSeconds: number): Drives {
  const { at, out } = roads();
  const seconds = new Float64Array(at.length).fill(Infinity);
  const came = new Int32Array(at.length).fill(-1);
  const via: Array<Road | undefined> = [];
  // A binary heap of [cost, junction].
  const heap: Array<[number, number]> = [[0, start]];
  seconds[start] = 0;
  while (heap.length) {
    const [cost, here] = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && heap[child + 1][0] < heap[child][0]) child += 1;
        if (heap[child][0] >= last[0]) break;
        heap[i] = heap[child];
        i = child;
      }
      heap[i] = last;
    }
    if (cost > seconds[here]) continue;
    for (const road of out[here]) {
      const next = cost + road.seconds;
      if (next >= seconds[road.to] || next > maxSeconds) continue;
      seconds[road.to] = next;
      came[road.to] = here;
      via[road.to] = road;
      let i = heap.length;
      heap.push([next, road.to]);
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (heap[parent][0] <= next) break;
        heap[i] = heap[parent];
        i = parent;
      }
      heap[i] = [next, road.to];
    }
  }
  const path = (to: number) => {
    const nodes = [to];
    while (came[nodes[0]] >= 0) nodes.unshift(came[nodes[0]]);
    return nodes;
  };
  const line = (to: number) => path(to).flatMap((node, index): LonLat[] => {
    const road = index ? via[node]! : null;
    if (!road?.bends) return [at[node]];
    const bends = decodeLine(road.bends);
    return [...(road.backwards ? bends.reverse() : bends), at[node]];
  });
  return { seconds, line };
}

/* ------------------------------------------------------------- HDB blocks */

export interface Building { id: number; floors: number; rings: string[]; at: LonLat }

export const buildings = once(() => {
  const byBlock = new Map<string, Building>();
  const all = rows(raw.outlines).map((row, id): Building => {
    const [floors, outline] = row.split(" ", 2);
    const rings = outline.split(",");
    const edge = decodeLine(rings[0]);
    const at: LonLat = [edge.reduce((sum, p) => sum + p[0], 0) / edge.length, edge.reduce((sum, p) => sum + p[1], 0) / edge.length];
    const building = { id, floors: Number(floors), rings, at };
    for (const key of row.slice(floors.length + outline.length + 2).split(";")) byBlock.set(key, building);
    return building;
  });
  return { all, byBlock };
});
