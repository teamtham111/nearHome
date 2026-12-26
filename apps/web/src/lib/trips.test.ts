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
  it("puts both modes for one place together, on one scale", () => {
    const [trip, ...rest] = buildTrips({ journey_results: [transit("a", 40), transit("b", 25)], regular_destination_journeys: [drive("a", 20), drive("b", 24)] }, ["a", "b"], work);
    expect(rest).toEqual([]);
    expect(trip).toMatchObject({ label: "Work", address: "1 Raffles Place", dayType: "WEEKDAY", time: "08:00:00", sources: ["OneMap", "Mapbox"] });
    expect(trip.modes.map((mode) => mode.label)).toEqual(["Public transport", "Driving"]);
    expect(trip.modes[0].values.map(({ tone, note, share }) => [tone, note, share])).toEqual([["worse", "15 min longer", 100], ["better", "Fastest", 63]]);
    expect(trip.modes[1].values.map(({ tone, note, share }) => [tone, note, share])).toEqual([["better", "Fastest", 50], ["worse", "4 min longer", 60]]);
  });

  it("does not colour a tie or a single known time", () => {
    const tie = buildTrips({ journey_results: [transit("a", 30.2), transit("b", 29.8)], regular_destination_journeys: [] }, ["a", "b"], work)[0].modes[0];
    expect(tie.values.map(({ tone, note }) => [tone, note])).toEqual([["neutral", "Same time"], ["neutral", "Same time"]]);
    const one = buildTrips({ journey_results: [transit("a", 30), transit("b", null, "FAILED")], regular_destination_journeys: [] }, ["a", "b"], work)[0].modes[0];
    expect(one.values.map(({ minutes, tone, note }) => [minutes, tone, note])).toEqual([[30, "neutral", ""], [null, "neutral", "We couldn't time this trip."]]);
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
