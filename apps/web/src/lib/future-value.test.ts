import { describe, expect, it } from "vitest";
import { buildResultsPreview } from "@/demo/fixtures";
import type { FairPriceData } from "./api";
import { leaseTooShort, projectValue, valueInputs } from "./future-value";
import { standardNetGain } from "./purchase";

describe("future value projection", () => {
  it("grows a long lease more than a short one", () => {
    expect(projectValue(924_505, 81, 10, 2.4).total).toBe(20.6);
    expect(projectValue(691_794, 58, 10, 2.4).total).toBe(1.9);
  });

  it("can't project a lease that would fall below 40 years", () => {
    expect(leaseTooShort(49.9)).toBe(true);
    expect(leaseTooShort(50)).toBe(false);
    expect(leaseTooShort(47, 7)).toBe(false);
    expect(leaseTooShort(47, 8)).toBe(true);
  });

  it("splits the gain into parts that add up to the total", () => {
    const { market, lease, total } = projectValue(691_794, 58, 10, 2.4);
    expect(market + lease).toBeCloseTo(total, 6);
    expect(lease).toBeLessThan(0);
  });

  it("uses the lease behind the estimate when the listing has none", () => {
    const listing = { listing_id: "a", display_name: "A", address: "A", asking_price: 500_000, floor_area_sqm: 90, flat_type: "4 ROOM" };
    expect(valueInputs(listing, { central_estimate: 510_000, remaining_lease_months_used: 1140 })).toEqual({ estimate: 510_000, leaseYears: 95 });
    expect(valueInputs(listing, { status: "INSUFFICIENT_EVIDENCE" })).toEqual({ estimate: null, leaseYears: null });
  });
});

describe("the sample flats", () => {
  it("both have a net gain or loss to rank", () => {
    const { comparison, session } = buildResultsPreview();
    for (const listing of session.listings) {
      expect(standardNetGain({ ...valueInputs(listing, comparison.fair_price_by_listing[listing.listing_id] as FairPriceData), asking: listing.asking_price })).not.toBeNull();
    }
  });
});
