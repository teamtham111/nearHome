import { hdbBlock } from "@/lib/check-a-place";
import type { LonLat } from "@/lib/polyline";

/** Schools have a section of their own. */
export const AMENITY_GROUPS = ["shopping", "healthcare", "parks"] as const;
export type AmenityGroup = (typeof AMENITY_GROUPS)[number];

export const TRAVEL_MODES = ["walk", "transit", "drive"] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number];
/** How many minutes away counts as nearby. */
export const MODE_LIMITS: Record<TravelMode, number> = { walk: 15, transit: 30, drive: 15 };

/** The data file built by data_pipeline/build_nearby_amenities.py. */
export interface AmenityData {
  places: Array<{ name: string; kind: string; detail: string; at: [number, number] }>;
  /** By street, then block. "near" lists schools, then AMENITY_GROUPS; each entry is [places within 15 minutes, [place index, metres][]]. */
  blocks: Record<string, Record<string, { at: [number, number]; near: Array<[number, Array<[number, number]>]> }>>;
  postal: Record<string, string>;
  /** Who the places come from; OpenStreetMap alone if missing. */
  sources?: string[];
}

/** One part of a trip. The line is an encoded polyline. */
export interface Leg { kind: "walk" | "bus" | "train" | "drive"; line: string; text: string }

export interface Amenity {
  name: string;
  kind: string;
  detail: string;
  at: LonLat;
  minutes: number;
  /** The walk along mapped paths; only when walking. */
  metres?: number;
  legs?: Leg[];
}

export interface FlatAmenities {
  at: LonLat;
  groups: Record<AmenityGroup, { within: number; list: Amenity[]; /** Every place within reach, as an encoded polyline. */ all?: string }>;
}

export interface AmenityAnswer { flats: Array<FlatAmenities | null>; sources?: string[] }

export const WALK_SPEED = 80;

const GROUP_OF_KIND: Record<string, AmenityGroup> = {
  Supermarket: "shopping", Mall: "shopping", Clinic: "healthcare", Polyclinic: "healthcare", Hospital: "healthcare", Park: "parks",
};
/** Null for a school. */
export const amenityGroup = (kind: string): AmenityGroup | null => GROUP_OF_KIND[kind] ?? null;

export function findBlock(data: AmenityData, address: string) {
  const parsed = hdbBlock(address);
  const exact = parsed && data.blocks[parsed.street]?.[parsed.block];
  if (exact) return exact;
  const postal = address.match(/\b\d{6}\b/)?.[0];
  const [number, street] = (postal && data.postal[postal]?.split("|")) || [];
  return (street && data.blocks[street]?.[number]) || null;
}

export function distanceText(metres: number): string {
  return metres < 995 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
}

export async function fetchAmenities(addresses: string[], mode: TravelMode, signal?: AbortSignal): Promise<AmenityAnswer> {
  const response = await fetch("/api/amenities", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ addresses, mode }),
    signal,
  });
  if (!response.ok) throw new Error("The nearby places could not be loaded.");
  return response.json() as Promise<AmenityAnswer>;
}
