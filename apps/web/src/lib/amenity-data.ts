import bundled from "@/data/nearby-amenities.json";
import type { AmenityData } from "@/lib/nearby-amenities";

/*
 * The nearby amenities data. Server only.
 * The database holds the fuller version, with Google's clinics and supermarkets. The file in the
 * repository is used until that is set up, and whenever it can't be read.
 */

const FRESH_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const TIMEOUT_MS = 8_000;

let stored: AmenityData | null = null;
let checkAgainAt = 0;
let loading: Promise<void> | null = null;

async function load(token: string) {
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/api/v1/amenity-data`, {
      headers: { "X-Amenity-Token": token },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Amenity data answered ${response.status}`);
    const data = (await response.json()) as AmenityData;
    if (!data.places?.length || !data.blocks) throw new Error("Amenity data is incomplete");
    stored = data;
    checkAgainAt = Date.now() + FRESH_MS;
  } catch (error) {
    console.error("Nearby amenities: using the last good copy.", error instanceof Error ? error.message : error);
    checkAgainAt = Date.now() + RETRY_MS;
  }
}

export async function amenityData(): Promise<AmenityData> {
  const token = process.env.AMENITY_DATA_TOKEN?.trim();
  if (token && Date.now() >= checkAgainAt) {
    loading ??= load(token).finally(() => { loading = null; });
    await loading;
  }
  return stored ?? (bundled as unknown as AmenityData);
}
