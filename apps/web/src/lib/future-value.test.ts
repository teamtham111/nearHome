import { describe, expect, it } from "vitest";
import { buildResultsPreview } from "@/demo/fixtures";
import type { FairPriceData } from "./api";
import { leaseTooShort, projectValue, standardGain, valueInputs } from "./future-value";
import { futureValueScore } from "./methodology-scoring";

describe("future value projection", () => {
  it("matches the sample figures pinned in the API tests", () => {
    const longLease = standardGain({ estimate: 924_505, asking: 960_000, leaseYears: 81 });
    const shortLease = standardGain({ estimate: 691_794, asking: 680_000, leaseYears: 58 });
    expect(longLease).toBe(16.1);
    expect(shortLease).toBe(3.7);
    expect(futureValueScore(longLease as number)).toBeCloseTo(74.5, 0);
    expect(futureValueScore(shortLease as number)).toBeCloseTo(39.1, 0);
  });

  it("gives no gain when the lease would fall below 40 years", () => {
    expect(standardGain({ estimate: 600_000, asking: 500_000, leaseYears: 49.9 })).toBeNull();
    expect(standardGain({ estimate: 600_000, asking: 500_000, leaseYears: 50 })).not.toBeNull();
    expect(leaseTooShort(47, 7)).toBe(false);
    expect(leaseTooShort(47, 8)).toBe(true);
  });

  it("splits the gain into parts that add up to the total", () => {
    const { start, market, lease, total } = projectValue(691_794, 680_000, 58, 10, 2.4);
    expect(start + market + lease).toBeCloseTo(total, 6);
    expect(lease).toBeLessThan(0);
  });

  it("breaks even at the growth rate it reports", () => {
    const { breakEven } = projectValue(700_000, 720_000, 70, 8, 2.4);
    expect(Math.abs(projectValue(700_000, 720_000, 70, 8, breakEven).total)).toBeLessThan(0.6);
  });

  it("uses the lease behind the estimate when the listing has none", () => {
    const listing = { listing_id: "a", display_name: "A", address: "A", asking_price: 500_000, floor_area_sqm: 90, flat_type: "4 ROOM" };
    expect(valueInputs(listing, { central_estimate: 510_000, remaining_lease_months_used: 1140 })).toEqual({ estimate: 510_000, asking: 500_000, leaseYears: 95 });
    expect(valueInputs(listing, { status: "INSUFFICIENT_EVIDENCE" })).toEqual({ estimate: null, asking: 500_000, leaseYears: null });
  });
});

describe("the sample flats", () => {
  it("both show a gain after the standard 10 years", () => {
    const { comparison, session } = buildResultsPreview();
    for (const listing of session.listings) {
      expect(standardGain(valueInputs(listing, comparison.fair_price_by_listing[listing.listing_id] as FairPriceData))).not.toBeNull();
    }
  });
});
