import { NextResponse } from "next/server";
import { z } from "zod";

import data from "@/data/nearby-amenities.json";
import { MAX_FLATS } from "@/lib/check-a-place";
import { flatAmenities, type AmenityData } from "@/lib/nearby-amenities";

export const runtime = "nodejs";

const requestSchema = z.object({ addresses: z.array(z.string().trim().min(1).max(255)).min(1).max(MAX_FLATS) });

/** The nearest schools, shops, healthcare and parks to each flat, on foot. */
export async function POST(request: Request) {
  const body = requestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ code: "INVALID_REQUEST", message: "Send one to five flat addresses." }, { status: 400 });
  }
  return NextResponse.json(
    { flats: body.data.addresses.map((address) => flatAmenities(data as unknown as AmenityData, address)) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
