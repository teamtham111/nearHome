import { describe, expect, it } from "vitest";

import { metresBetween, decodeLine } from "@/lib/polyline";
import type { DrivingFlat, SalesFlat, SchoolsFlat, TransportFlat } from "@/lib/flat-maps-types";
import { POST } from "./route";

const ask = (body: unknown) => POST(new Request("http://localhost/api/maps", { method: "POST", body: JSON.stringify(body) }));
const flatsOf = async <T,>(map: string, flats: unknown[]) => (await (await ask({ map, flats })).json()).flats as Array<T | null>;
const address = "Blk 214 Bishan Street 23, Singapore";

describe("POST /api/maps", () => {
  it("counts direct bus areas and stations the way the ranking does", async () => {
    // The ranking engine gives 9 and 14 areas for these two blocks.
    const [bishan, serangoon, missing] = await flatsOf<TransportFlat>("transport", [{ address }, { address: "Blk 206 Serangoon Central" }, { address: "1 Nowhere Road" }]);
    expect([bishan!.areas.length, serangoon!.areas.length]).toEqual([9, 14]);
    expect([bishan!.station, serangoon!.station]).toEqual(["Bishan", "Serangoon"]);
    expect(Object.values(bishan!.trains).filter(([minutes]) => minutes <= 30)).toHaveLength(142);
    expect(missing).toBeNull();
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
    const bus = (number: string, to: string) => bishan!.areas.flatMap((area) => area.buses).find((item) => item.number === number && item.to === to);
    expect(bus("156", "Clementi")).toMatchObject({ end: "Clementi interchange", loop: false });
    expect(bus("53", "Changi Airport")).toMatchObject({ end: "Bishan interchange", loop: true });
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
