import { describe, expect, it } from "vitest";

import { buildTrips } from "@/lib/trips";

const transit = (listing_id: string, duration_minutes: number | null, status = "AVAILABLE") => ({
  listing_id, important_location_id: "work", mode: "PUBLIC_TRANSPORT", duration_minutes, difference_from_fastest_seconds: null, is_fastest: null, status, provider: "ONEMAP", requested_day_type: "WEEKDAY", requested_time_local: "08:00:00",
});
const drive = (listing_id: string, duration_minutes: number | null) => ({
  journey_estimate_id: `d-${listing_id}`, listing_id, important_location_id: "work", destination_label: "Raffles Place", destination_address: "Raffles Place, Singapore", selected_day_type: "WEEKDAY", selected_time_local: "08:00:00", duration_minutes, difference_from_fastest_seconds: null, is_fastest: null, status: "AVAILABLE", provider: "MAPBOX", source: "traffic-aware route matrix", confidence: "LOW",
});
const work = [{ important_location_id: "work", label: "Work", formatted_address: "1 Raffles Place Singapore 048616" }];

describe("buildTrips", () => {
  it("uses the way of travel chosen for the place, or the one it was timed by", () => {
    const both = { journey_results: [transit("a", 40), transit("b", 25)], regular_destination_journeys: [drive("a", 20), drive("b", 24)] };
    const [trip, ...rest] = buildTrips(both, ["a", "b"], work);
    expect(rest).toEqual([]);
    expect(trip).toMatchObject({ label: "Work", address: "1 Raffles Place", mode: "PUBLIC_TRANSPORT", dayType: "WEEKDAY", time: "08:00:00", sources: ["OneMap"] });
    expect(trip.values.map(({ tone, note }) => [tone, note])).toEqual([["worse", "15 min longer"], ["better", "Fastest"]]);
    const byCar = buildTrips(both, ["a", "b"], [{ ...work[0], transport_mode: "DRIVING" }])[0];
    expect([byCar.mode, byCar.sources, byCar.values.map((value) => value.minutes)]).toEqual(["DRIVING", ["Mapbox"], [20, 24]]);
    expect(buildTrips({ ...both, regular_destination_journeys: [] }, ["a"], [{ ...work[0], transport_mode: "DRIVING" }])[0].mode).toBe("PUBLIC_TRANSPORT");
  });

  it("does not colour a tie or a single known time", () => {
    const tie = buildTrips({ journey_results: [transit("a", 30.2), transit("b", 29.8)], regular_destination_journeys: [] }, ["a", "b"], work)[0];
    expect(tie.values.map(({ tone, note }) => [tone, note])).toEqual([["neutral", "Same time"], ["neutral", "Same time"]]);
    const one = buildTrips({ journey_results: [transit("a", 30), transit("b", null, "FAILED")], regular_destination_journeys: [] }, ["a", "b"], work)[0];
    expect(one.values.map(({ minutes, tone, note }) => [minutes, tone, note])).toEqual([[30, "neutral", ""], [null, "neutral", "We couldn't time this trip."]]);
  });

  it("puts the route in words, with whole minutes that add up", () => {
    const route = { ways: [{ seconds: 1650, steps: [
      { kind: "walk" as const, seconds: 200, to: "BISHAN MRT STATION", path: "_p~iF~ps|U_ulLnnqC" },
      { kind: "wait" as const, seconds: 70 },
      { kind: "train" as const, seconds: 760, from: "BISHAN MRT STATION", to: "CITY HALL MRT STATION", line: "NS", stops: 8 },
      { kind: "walk" as const, seconds: 100, to: "OPP CITY HALL" },
      { kind: "bus" as const, seconds: 330, to: "RAFFLES PLACE", line: "10", stops: 1 },
      { kind: "walk" as const, seconds: 190, to: "Destination" },
    ] }] };
    const way = buildTrips({ journey_results: [{ ...transit("a", 27.5), route }], regular_destination_journeys: [] }, ["a"], work)[0].values[0].ways[0];
    expect(way.minutes).toBe(28);
    expect(way.steps.reduce((total, step) => total + step.minutes, 0)).toBe(28);
    expect(way.steps.map(({ text, note, line }) => [text, note, line])).toEqual([
      ["Walk to Bishan station", "", ""], ["Wait for the train", "", ""], ["North–South Line to City Hall", "8 stops", "NSL"],
      ["Walk to the bus stop", "Opp City Hall", ""], ["Bus 10 to Raffles Place", "1 stop", "10"], ["Walk to Work", "", ""],
    ]);
    expect(way.steps[0].path).toHaveLength(2);
    expect(way.steps[2].from).toBe("Bishan station");
  });

  it("calls a walk inside one station a change of trains", () => {
    const train = (line: string, to: string) => ({ kind: "train" as const, seconds: 300, line, to, stops: 2 });
    const route = { ways: [{ seconds: 720, steps: [train("NE", "DHOBY GHAUT MRT STATION"), { kind: "walk" as const, seconds: 120, to: "DHOBY GHAUT MRT STATION" }, train("NS", "ORCHARD MRT STATION")] }] };
    expect(buildTrips({ journey_results: [{ ...transit("a", 12), route }], regular_destination_journeys: [] }, ["a"], work)[0].values[0].ways[0].steps[1].text).toBe("Change trains at Dhoby Ghaut");
  });

  it("takes a drive's route from the same flat", () => {
    const route = { ways: [{ seconds: 1200, steps: [{ kind: "drive" as const, seconds: 1200, metres: 12_400, path: null }] }] };
    const [trip] = buildTrips({ journey_results: [{ ...transit("a", 20), mode: "DRIVING", route }], regular_destination_journeys: [drive("a", 20), drive("b", 24)] }, ["a", "b"], [{ ...work[0], transport_mode: "DRIVING" }]);
    expect(trip.values.map((value) => value.ways.map((way) => way.steps[0].text))).toEqual([["Drive about 12 km"], []]);
  });

  it("tidies the capitals in OneMap addresses", () => {
    const address = (formatted_address: string) => buildTrips({ journey_results: [transit("a", 30)], regular_destination_journeys: [] }, ["a"], [{ ...work[0], formatted_address }])[0].address;
    expect(address("5 RAFFLES PLACE RAFFLES PLACE MRT STATION (EW14 / NS26) SINGAPORE 048618")).toBe("5 Raffles Place Raffles Place MRT Station (EW14 / NS26)");
    expect(address("588D ANG MO KIO STREET 52 SINGAPORE 564588")).toBe("588D Ang Mo Kio Street 52");
  });

  it("lists trips in the order the places were saved", () => {
    const gym = { ...transit("a", 10), important_location_id: "gym" };
    const trips = buildTrips({ journey_results: [gym, transit("a", 30)], regular_destination_journeys: [] }, ["a"], [...work, { important_location_id: "gym", label: "Gym" }]);
    expect(trips.map((trip) => trip.label)).toEqual(["Work", "Gym"]);
  });

  it("falls back to the destination name when the saved place is missing", () => {
    const [trip] = buildTrips({ journey_results: [], regular_destination_journeys: [drive("a", 20), drive("b", 24)] }, ["a", "b"]);
    expect(trip).toMatchObject({ label: "Raffles Place", address: null });
    expect(buildTrips({ journey_results: [], regular_destination_journeys: [] }, ["a"])).toEqual([]);
  });
});
