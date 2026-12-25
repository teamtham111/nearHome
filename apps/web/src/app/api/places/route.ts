import { NextResponse } from "next/server";
import { z } from "zod";

import network from "@/data/check-a-place.json";
import { MAX_FLATS, answerPlaces, type PlaceNetwork } from "@/lib/check-a-place";

export const runtime = "nodejs";

const walksSchema = z.record(z.string().max(60), z.number().min(0).max(120)).refine((walks) => Object.keys(walks).length <= 50);
const requestSchema = z.object({
  flats: z
    .array(z.object({
      address: z.string().trim().min(1).max(255),
      walks: z.object({ stops: walksSchema, stations: walksSchema }).optional(),
    }))
    .min(1)
    .max(MAX_FLATS),
});

/** The direct buses and train time from each flat to every place in "Check a place". */
export async function POST(request: Request) {
  const body = requestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ code: "INVALID_REQUEST", message: "Send one to five flat addresses." }, { status: 400 });
  }
  return NextResponse.json(answerPlaces(network as unknown as PlaceNetwork, body.data.flats), {
    headers: { "Cache-Control": "no-store" },
  });
}
