import type { DrivingFlat, SalesFlat, SchoolsFlat, TransportFlat } from "@/lib/flat-maps-types";
import type { LonLat } from "@/lib/polyline";

interface MapRequests {
  transport: { flat: { stops?: string[]; station?: string }; answer: TransportFlat };
  driving: { flat: { road?: { name: string; at: LonLat }; next?: { name: string; at: LonLat } }; answer: DrivingFlat };
  schools: { flat: { chosen?: string[] }; answer: SchoolsFlat };
  sales: { flat: { sales: Array<{ block: string; street: string }> }; answer: SalesFlat };
}

/** What one of the comparison page's maps draws, for each flat; null when its block isn't in the HDB register. */
export async function fetchMaps<K extends keyof MapRequests>(map: K, flats: Array<{ address: string } & MapRequests[K]["flat"]>, signal?: AbortSignal): Promise<Array<MapRequests[K]["answer"] | null>> {
  const response = await fetch("/api/maps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ map, flats }), signal });
  if (!response.ok) throw new Error("The map could not be loaded.");
  return ((await response.json()) as { flats: Array<MapRequests[K]["answer"] | null> }).flats;
}
