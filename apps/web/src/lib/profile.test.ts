import { describe, expect, it } from "vitest";

import { needsCheck, newFlats, readyFlats } from "./flat-checks";
import type { SessionListing } from "./api";
import { profileBody, sameChoices, savedChoices, type BuyerProfile, type ProfileChoices } from "./profile";

const work = { important_location_id: "trip-1", label: "Work", place_id: "p1", formatted_address: "Raffles Place", latitude: 1.284, longitude: 103.852, usual_day_type: "WEEKDAY" as const, departure_time_local: "08:00:00", transport_mode: "DRIVING" };
const saved = { max_budget: 730000, main_transport_mode: "BOTH", priorities: ["SPACE", "LEASE"], important_locations: [work], schools_matter: false, named_schools: [] } as unknown as BuyerProfile;
const typed: ProfileChoices = { max_budget: 730000, main_transport_mode: "BOTH", priorities: ["SPACE", "LEASE"], trips: [{ ...work, departure_time_local: "08:00" }], schools_matter: false, named_schools: [] };

describe("saved choices", () => {
  it("sees no change when nothing was changed, however the time is written", () => {
    expect(sameChoices(typed, savedChoices(saved))).toBe(true);
  });

  it("sees a new order, a new time and a removed trip", () => {
    expect(sameChoices({ ...typed, priorities: ["LEASE", "SPACE"] }, savedChoices(saved))).toBe(false);
    expect(sameChoices({ ...typed, trips: [{ ...work, departure_time_local: "09:00" }] }, savedChoices(saved))).toBe(false);
    expect(sameChoices({ ...typed, trips: [] }, savedChoices(saved))).toBe(false);
  });

  it("sends a saved trip's id, so it keeps its times, and none for a new trip", () => {
    const { important_locations } = profileBody({ ...typed, trips: [work, { label: "Gym" }] });
    expect(important_locations[0]).toHaveProperty("important_location_id", "trip-1");
    expect(important_locations[1]).not.toHaveProperty("important_location_id");
  });
});

describe("flats to check", () => {
  const flat = (listing_id: string, check_state?: string) => ({ listing_id, check_state }) as SessionListing;

  it("only a flat with no results needs a check", () => {
    const listings = [flat("a", "checked"), flat("b", "incomplete")];
    expect(needsCheck({ listings })).toBe(false);
    expect(needsCheck({ listings: [...listings, flat("c", "new")] })).toBe(true);
    expect(newFlats({ listings: [...listings, flat("c", "new")] }).map((item) => item.listing_id)).toEqual(["c"]);
    expect(readyFlats({ listings }).map((item) => item.listing_id)).toEqual(["a", "b"]);
  });
});
