import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { areasWithin, busesWithin } from "@/components/transport-section";
import { TRIP_LIMITS } from "@/lib/bus-area-ranks";
import { metresBetween, decodeLine } from "@/lib/polyline";
import type { DrivingFlat, SalesFlat, SchoolsFlat, TransportFlat } from "@/lib/flat-maps-types";
import { POST } from "./route";

const ask = (body: unknown) => POST(new Request("http://localhost/api/maps", { method: "POST", body: JSON.stringify(body) }));
const flatsOf = async <T,>(map: string, flats: unknown[]) => (await (await ask({ map, flats })).json()).flats as Array<T | null>;
const address = "Blk 214 Bishan Street 23, Singapore";

describe("POST /api/maps", () => {
  it("counts areas and stations the way the ranking does", async () => {
    const [bishan, serangoon, missing] = await flatsOf<TransportFlat>("transport", [{ address }, { address: "Blk 206 Serangoon Central" }, { address: "1 Nowhere Road" }]);
    const ranked = (JSON.parse(readFileSync("../../data_pipeline/fixtures/bus_area_counts.json", "utf8")) as { blocks: Record<string, [number, number]> }).blocks;
    const counts = (flat: TransportFlat) => { const { directCount, count } = areasWithin(flat, 60); return [directCount, count]; };
    expect(counts(bishan!)).toEqual(ranked["214|BISHAN STREET 23"]);
    expect(counts(serangoon!)).toEqual(ranked["206|SERANGOON CENTRAL"]);
    expect([bishan!.station, serangoon!.station]).toEqual(["Bishan", "Serangoon"]);
    expect(Object.values(bishan!.trains).filter(([minutes]) => minutes <= 30)).toHaveLength(142);
    expect(missing).toBeNull();
  });

  it("never reaches fewer areas with a bus change than by direct bus", async () => {
    const flats = await flatsOf<TransportFlat>("transport", [{ address }, { address: "Blk 206 Serangoon Central" }]);
    for (const flat of flats) for (const limit of TRIP_LIMITS) {
      const { directCount, count, direct } = areasWithin(flat!, limit);
      expect(count).toBeGreaterThanOrEqual(directCount);
      for (const { trip, way } of direct) expect(busesWithin(trip, limit)[0].minutes).toBe(way.minutes);
    }
  });

  it("finds bus trips that change at the stop where the first bus drops you", async () => {
    const [bishan] = await flatsOf<TransportFlat>("transport", [{ address }]);
    expect(bishan!.trips).toHaveLength(32);
    expect(bishan!.trips.find((trip) => trip.name === "Bishan")).toMatchObject({ walk: expect.any(Number), ways: [] });
    for (const { at, ways } of bishan!.trips) {
      for (const { minutes, legs } of ways) {
        expect(minutes).toBeLessThanOrEqual(90);
        expect(metresBetween(legs[legs.length - 1].at, at)).toBeLessThanOrEqual(400);
        if (legs.length === 2) expect(metresBetween(decodeLine(legs[1].line)[0], legs[0].at)).toBeLessThan(5);
      }
    }
    // The ranking was worked out with the same rules.
    expect(bishan!.trips.filter((trip) => trip.ways.some((way) => way.minutes <= 90) || trip.walk !== null).length).toBeGreaterThan(20);
  });

  it("says where each bus ends, and where a loop turns back", async () => {
    const [bishan] = await flatsOf<TransportFlat>("transport", [{ address }]);
    const end = (number: string, area: string) => bishan!.trips.find((trip) => trip.name === area)!.buses.find((bus) => bus.number === number)?.end;
    expect(end("156", "Clementi")).toBe("Clementi interchange");
    expect(end("53", "Pasir Ris")).toBe("Changi Airport, then back to Bishan interchange");
  });

  it("starts each drive near the flat, and draws the nearest major road when it is given", async () => {
    const [flat] = await flatsOf<DrivingFlat>("driving", [{ address, road: { name: "Marymount Road", at: [103.84185, 1.36041] } }]);
    expect(flat!.routes.map((route) => route.name)).toEqual(["Marymount Road", "Raffles Place", "Jurong East", "Tampines"]);
    for (const route of flat!.routes) {
      expect(metresBetween(decodeLine(route.line)[0], flat!.at)).toBeLessThan(400);
    }
  });

  it("lists every school within 2 km, and the chosen school wherever it is", async () => {
    const [near, far] = await flatsOf<SchoolsFlat>("schools", [{ address, chosen: ["Ai Tong School"] }, { address: "Blk 206 Serangoon Central", chosen: ["Ai Tong School"] }]);
    expect(near!.schools.filter((school) => school.metres <= 1000)).toHaveLength(5);
    expect(near!.schools.filter((school) => school.metres <= 2000)).toHaveLength(20);
    expect(far!.schools.filter((school) => school.metres > 2100).map((school) => school.name)).toEqual(["Ai Tong School"]);
  });

  it("finds the buildings of similar sales", async () => {
    const [flat] = await flatsOf<SalesFlat>("sales", [{ address, sales: [{ block: "220", street: "BISHAN ST 23" }, { block: "9999", street: "BISHAN ST 23" }] }]);
    expect(flat!.own).not.toBeNull();
    expect(flat!.blocks.map((block) => block.id)).toEqual(expect.arrayContaining([flat!.own, flat!.sales[0]]));
    expect(flat!.sales[1]).toBeNull();
  });

  it("rejects a bad request", async () => {
    expect((await ask({ map: "moon", flats: [{ address }] })).status).toBe(400);
    expect((await ask({ map: "schools", flats: [] })).status).toBe(400);
  });
});
