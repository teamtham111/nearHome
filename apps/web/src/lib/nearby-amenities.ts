import { hdbBlock } from "@/lib/check-a-place";

export const AMENITY_GROUPS = ["schools", "shopping", "healthcare", "parks"] as const;
export type AmenityGroup = (typeof AMENITY_GROUPS)[number];

/** The data file built by data_pipeline/build_nearby_amenities.py. */
export interface AmenityData {
  places: Array<{ name: string; kind: string; detail: string; at: [number, number] }>;
  /** By street, then block. "near" follows AMENITY_GROUPS; each entry is [places within 15 minutes, [place index, metres][]]. */
  blocks: Record<string, Record<string, { at: [number, number]; near: Array<[number, Array<[number, number]>]> }>>;
  postal: Record<string, string>;
}

export interface Amenity {
  name: string;
  kind: string;
  detail: string;
  at: [number, number];
  metres: number;
  minutes: number;
}

export interface FlatAmenities {
  at: [number, number];
  groups: Record<AmenityGroup, { within: number; nearest: Amenity[] }>;
}

const WALK_SPEED = 80;

export function flatAmenities(data: AmenityData, address: string): FlatAmenities | null {
  const parsed = hdbBlock(address);
  let block = parsed ? data.blocks[parsed.street]?.[parsed.block] : undefined;
  if (!block) {
    const postal = address.match(/\b\d{6}\b/)?.[0];
    const [number, street] = (postal && data.postal[postal]?.split("|")) || [];
    block = street ? data.blocks[street]?.[number] : undefined;
  }
  if (!block) return null;
  const { at, near } = block;
  const groups = Object.fromEntries(AMENITY_GROUPS.map((group, index) => {
    const [within, nearest] = near[index];
    return [group, {
      within,
      nearest: nearest.map(([place, metres]) => ({ ...data.places[place], metres, minutes: Math.max(1, Math.round(metres / WALK_SPEED)) })),
    }];
  })) as FlatAmenities["groups"];
  return { at, groups };
}

export function distanceText(metres: number): string {
  return metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(1)} km`;
}

/* ---- The small street map: which tiles to show, and where the pins go ---- */

/** The map is drawn in these units and scales to whatever width it gets. */
export const MAP_WIDTH = 420;
export const MAP_HEIGHT = 320;
const PIN_GAP = 32;
const EDGE = 18;
/** About 900 m across, so a flat next to a park doesn't zoom in to one block. */
const MIN_SPAN = 900 / 40_075_017;
const MAX_ZOOM = 18;

export interface MapView {
  tiles: Array<{ z: number; x: number; y: number; left: number; top: number; size: number }>;
  home: [number, number];
  pins: Array<[number, number]>;
}

function world([lat, lon]: [number, number]): [number, number] {
  const rad = (lat * Math.PI) / 180;
  return [(lon + 180) / 360, (1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2];
}

/** Moves pins apart until none covers another or the flat, keeping them on the map. */
function spread(points: Array<[number, number]>, home: [number, number]): Array<[number, number]> {
  const pins = points.map(([x, y]): [number, number] => [x, y]);
  for (let round = 0; round < 200; round += 1) {
    let moved = false;
    pins.forEach((pin, index) => {
      for (const other of [home, ...pins.slice(0, index)]) {
        let dx = pin[0] - other[0];
        let dy = pin[1] - other[1];
        let gap = Math.hypot(dx, dy);
        if (gap >= PIN_GAP - 0.5) continue;
        if (gap < 0.1) [dx, dy, gap] = [Math.cos(index + 1), Math.sin(index + 1), 1];
        const push = (PIN_GAP - Math.min(gap, PIN_GAP)) * 0.6 + (gap === 1 ? 1 : 0);
        pin[0] += (dx / gap) * push;
        pin[1] += (dy / gap) * push;
        moved = true;
      }
      pin[0] = Math.min(MAP_WIDTH - EDGE, Math.max(EDGE, pin[0]));
      pin[1] = Math.min(MAP_HEIGHT - EDGE, Math.max(EDGE, pin[1]));
    });
    if (!moved) break;
  }
  return pins;
}

export function mapView(home: [number, number], places: Array<[number, number]>): MapView {
  const points = [home, ...places].map(world);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const middle = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  // Leave room around the outermost pins.
  const span = Math.max(
    (Math.max(...xs) - Math.min(...xs)) * (MAP_WIDTH / (MAP_WIDTH - 90)),
    (Math.max(...ys) - Math.min(...ys)) * (MAP_HEIGHT / (MAP_HEIGHT - 90)) * (MAP_WIDTH / MAP_HEIGHT),
    MIN_SPAN,
  );
  const scale = MAP_WIDTH / span;
  const left = middle[0] - span / 2;
  const top = middle[1] - (span * MAP_HEIGHT) / MAP_WIDTH / 2;
  const place = ([x, y]: [number, number]): [number, number] => [(x - left) * scale, (y - top) * scale];

  const z = Math.min(MAX_ZOOM, Math.max(11, Math.round(Math.log2(scale / 256))));
  const count = 2 ** z;
  const size = scale / count;
  const tiles: MapView["tiles"] = [];
  for (let x = Math.floor(left * count); x * size < (left + span) * scale; x += 1) {
    for (let y = Math.floor(top * count); y * size < top * scale + MAP_HEIGHT; y += 1) {
      tiles.push({ z, x, y, left: x * size - left * scale, top: y * size - top * scale, size });
    }
  }
  const [homePoint, ...pinPoints] = points.map(place);
  return { tiles, home: homePoint, pins: spread(pinPoints, homePoint) };
}

export async function fetchAmenities(addresses: string[], signal?: AbortSignal): Promise<{ flats: Array<FlatAmenities | null> }> {
  const response = await fetch("/api/amenities", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ addresses }),
    signal,
  });
  if (!response.ok) throw new Error("The nearby places could not be loaded.");
  return response.json() as Promise<{ flats: Array<FlatAmenities | null> }>;
}
