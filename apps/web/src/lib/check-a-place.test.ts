import { describe, expect, it } from "vitest";

import raw from "@/data/check-a-place.json";
import { answerPlaces, hdbBlock, locateBlock, measuredWalks, placeTrips, type PlaceNetwork } from "@/lib/check-a-place";
import type { ModelRollupData } from "@/lib/api";

const real = raw as unknown as PlaceNetwork;

// One degree of latitude is about 111 km, so 0.001 is about 111 m, or a 2-minute walk.
const small: PlaceNetwork = {
  places: [{ name: "Town", known_for: "Town Mall", at: [1.4, 103.8] }, { name: "Port", known_for: "", at: [1.5, 103.8] }],
  stops: {
    near: { at: [1.301, 103.8], rides: [[0, "7", 20, 8], [0, "10", 12, null]] },
    further: { at: [1.303, 103.8], rides: [[0, "7", 10, 8]] },
    tooFar: { at: [1.31, 103.8], rides: [[0, "99", 5, 8]] },
  },
  stations: { Home: [1.305, 103.8], Town: [1.4, 103.8] },
  trains: { Home: [[15, 1], null], Town: [[0, 0], null] },
  blocks: { "HOME STREET": { "1A": [1.3, 103.8] } },
  postal: { "123456": "1A|HOME STREET" },
};

describe("hdbBlock", () => {
  it("reads the block and street however the listing writes them", () => {
    for (const address of ["Blk 291 Bukit Batok East Avenue 6", "291 BT BATOK EAST AVE 6, Singapore 650291", "Block 291, Bt Batok East Ave 6"]) {
      expect(hdbBlock(address)).toEqual({ block: "291", street: "BUKIT BATOK EAST AVENUE 6" });
    }
    expect(hdbBlock("8 St. George's Lane")).toEqual({ block: "8", street: "SAINT GEORGES LANE" });
    expect(hdbBlock("420 D Northshore Drive")?.block).toBe("420D");
    expect(hdbBlock("Orchard Road")).toBeNull();
  });
});

describe("locateBlock", () => {
  it("uses the block and street, then the postal code", () => {
    expect(locateBlock(small, "1A Home St")).toEqual([1.3, 103.8]);
    expect(locateBlock(small, "Some Condo Name, Singapore 123456")).toEqual([1.3, 103.8]);
    expect(locateBlock(small, "2 Home Street")).toBeNull();
  });

  it("finds every HDB block in the data file by its address", () => {
    const missed = Object.entries(real.blocks).flatMap(([street, blocks]) =>
      Object.keys(blocks).filter((block) => locateBlock(real, `Blk ${block} ${street}`) !== blocks[block]).map((block) => `${block} ${street}`));
    expect(missed).toEqual([]);
    expect(Object.keys(real.postal).length).toBeGreaterThan(10_000);
  });
});

describe("placeTrips", () => {
  const [town, port] = placeTrips(small, [1.3, 103.8]);

  it("counts each bus once, at its quickest stop within a 10-minute walk", () => {
    expect(town.buses).toEqual([
      { number: "10", walk: 2, ride: 12, every: null },
      { number: "7", walk: 5, ride: 10, every: 8 },
    ]);
    expect(port.buses).toEqual([]);
  });

  it("adds the walk to the train time", () => {
    expect(town.train).toEqual({ status: "available", minutes: 24, changes: 1, station: "Home", walkOnly: false });
    expect(port.train).toEqual({ status: "no_station_at_place" });
    expect(town.walk).toBeNull();
  });

  it("prefers walks that were already measured", () => {
    const [measured] = placeTrips(small, [1.3, 103.8], { stops: { near: 14, further: 6 }, stations: { Home: 5 } });
    expect(measured.buses).toEqual([{ number: "7", walk: 6, ride: 10, every: 8 }]);
    expect(measured.train).toMatchObject({ minutes: 20 });
  });

  it("says when a place is within walking distance", () => {
    expect(placeTrips(small, [1.401, 103.8])[0].walk).toBe(2);
  });
});

describe("the real network", () => {
  it("answers for the two sample flats", () => {
    const { places, flats } = answerPlaces(real, [{ address: "Blk 214 Bishan Street 23, Singapore" }, { address: "Blk 11 Holland Drive, Singapore" }, { address: "1 Nowhere Road" }]);
    const orchard = places.findIndex((place) => place.name === "Orchard");
    expect(flats[0]?.[orchard].buses.map((bus) => bus.number)).toEqual(["54"]);
    expect(flats[1]?.[orchard].buses).toHaveLength(6);
    expect(flats[0]?.[orchard].train).toMatchObject({ status: "available", station: "Bishan", changes: 0 });
    expect(flats[1]?.[places.findIndex((place) => place.name === "Holland Village")].walk).toBe(7);
    expect(flats[2]).toBeNull();
  });
});

describe("measuredWalks", () => {
  it("takes the walks from the access result and ignores feeder buses", () => {
    const rollup = { components: [{ name: "access", value: {
      walkable_bus_stops: [{ bus_stop_code: "53239", walk_minutes: 4.2 }, { bus_stop_code: "53231", walk_minutes: null }],
      practical_rail_entries: [{ access_mode: "direct_walk", station_name: "Bishan", walk_minutes: 11 }, { access_mode: "feeder_bus", station_name: "Ang Mo Kio", walk_minutes: 3 }],
    } }] } as unknown as ModelRollupData;
    expect(measuredWalks(rollup)).toEqual({ stops: { "53239": 4.2 }, stations: { Bishan: 11 } });
    expect(measuredWalks(undefined)).toEqual({ stops: {}, stations: {} });
  });
});
