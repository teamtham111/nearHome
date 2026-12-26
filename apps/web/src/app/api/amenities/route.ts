import { NextResponse } from "next/server";
import { z } from "zod";

import data from "@/data/nearby-amenities.json";
import { flatAmenities } from "@/lib/amenity-trips";
import { MAX_FLATS } from "@/lib/check-a-place";
import { TRAVEL_MODES, findBlock, type AmenityData } from "@/lib/nearby-amenities";

export const runtime = "nodejs";

const requestSchema = z.object({
  addresses: z.array(z.string().trim().min(1).max(255)).min(1).max(MAX_FLATS),
  mode: z.enum(TRAVEL_MODES).default("walk"),
});

/** The schools, shops, healthcare and parks each flat can reach on foot, by public transport or by car. */
export async function POST(request: Request) {
  const body = requestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ code: "INVALID_REQUEST", message: "Send one to five flat addresses." }, { status: 400 });
  }
  const amenities = data as unknown as AmenityData;
  const { addresses, mode } = body.data;
  return NextResponse.json(
    { flats: addresses.map((address) => { const block = findBlock(amenities, address); return block && flatAmenities(amenities, block, mode); }) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
