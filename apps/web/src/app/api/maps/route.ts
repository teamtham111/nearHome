import { NextResponse } from "next/server";
import { z } from "zod";

import places from "@/data/check-a-place.json";
import amenities from "@/data/nearby-amenities.json";
import { MAX_FLATS, locateBlock, type PlaceNetwork } from "@/lib/check-a-place";
import { drivingFlat, salesFlat, schoolsFlat, transportFlat } from "@/lib/flat-maps";
import type { AmenityData } from "@/lib/nearby-amenities";

export const runtime = "nodejs";

const name = z.string().trim().min(1).max(80);
const flat = { address: z.string().trim().min(1).max(255) };
const list = <T extends z.ZodRawShape>(shape: T) => z.array(z.object({ ...flat, ...shape })).min(1).max(MAX_FLATS);
const point = z.tuple([z.number().min(103).max(105), z.number().min(1).max(2)]);
const requestSchema = z.discriminatedUnion("map", [
  z.object({ map: z.literal("transport"), flats: list({ stops: z.array(z.string().max(10)).max(60).optional(), station: name.optional() }) }),
  z.object({ map: z.literal("driving"), flats: list({ road: z.object({ name, at: point }).optional(), next: z.object({ name, at: point }).optional() }) }),
  z.object({ map: z.literal("schools"), flats: list({ chosen: z.array(z.string().max(120)).max(20).optional() }) }),
  z.object({ map: z.literal("sales"), flats: list({ sales: z.array(z.object({ block: z.string().max(10), street: name })).max(20) }) }),
]);

/** What the comparison page's maps draw for each flat; null when its block isn't in the HDB register. */
export async function POST(request: Request) {
  const body = requestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ code: "INVALID_REQUEST", message: "Send one to five flat addresses." }, { status: 400 });
  }
  const { data } = body;
  const flats = data.flats.map((item, index) => {
    const found = locateBlock(places as unknown as PlaceNetwork, item.address);
    if (!found) return null;
    const home: [number, number] = [found[1], found[0]];
    if (data.map === "transport") return transportFlat(home, data.flats[index]);
    if (data.map === "driving") return drivingFlat(home, data.flats[index]);
    if (data.map === "schools") return schoolsFlat(home, (amenities as unknown as AmenityData).places, data.flats[index].chosen ?? []);
    return salesFlat(home, item.address, data.flats[index].sales);
  });
  return NextResponse.json({ flats }, { headers: { "Cache-Control": "no-store" } });
}
