import { describe, expect, it } from "vitest";
import { buildResultsPreview } from "@/demo/fixtures";
import type { FairPriceData } from "./api";
import { growthAgainstLease, leaseTooShort, projectValue, purchaseGain, standardGain, valueInputs, valuePath } from "./future-value";
import { futureValueScore } from "./methodology-scoring";

describe("future value projection", () => {
  it("matches the sample figures pinned in the API tests", () => {
    const longLease = standardGain({ estimate: 924_505, leaseYears: 81 });
    const shortLease = standardGain({ estimate: 691_794, leaseYears: 58 });
    expect(longLease).toBe(20.6);
    expect(shortLease).toBe(1.9);
    expect(futureValueScore(longLease as number)).toBe(100);
    expect(futureValueScore(shortLease as number)).toBeCloseTo(9.5, 0);
  });

  it("gives no gain when the lease would fall below 40 years", () => {
    expect(standardGain({ estimate: 600_000, leaseYears: 49.9 })).toBeNull();
    expect(standardGain({ estimate: 600_000, leaseYears: 50 })).not.toBeNull();
    expect(leaseTooShort(47, 7)).toBe(false);
    expect(leaseTooShort(47, 8)).toBe(true);
  });

  it("splits the gain into parts that add up to the total", () => {
    const { market, lease, total } = projectValue(691_794, 58, 10, 2.4);
    expect(market + lease).toBeCloseTo(total, 6);
    expect(lease).toBeLessThan(0);
  });

  it("draws a path that starts at the estimate and ends at the projected value", () => {
    const path = valuePath(691_794, 58, 2.4);
    expect(path).toHaveLength(16);
    expect(path[0].value).toBe(691_794);
    expect(path[10].value).toBeCloseTo(projectValue(691_794, 58, 10, 2.4).value, 4);
    expect(path[10].market).toBeGreaterThan(path[10].value);
    // A lease of 47 years drops below 40 after the seventh year.
    expect(valuePath(600_000, 47, 2.4)).toHaveLength(8);
  });

  it("explains the gain or loss as market growth against the lease", () => {
    const why = (growth: number, lease = 58) => growthAgainstLease(projectValue(691_794, lease, 10, growth));
    expect(why(2.4)).toMatch(/so the value rises/);
    expect(why(1)).toMatch(/takes away more .* so the value falls/);
    expect(why(0)).toMatch(/isn’t growing/);
    expect(why(-1)).toMatch(/both pull the value down/);
  });

  it("breaks even at the growth rate it reports", () => {
    const { breakEven } = projectValue(700_000, 70, 8, 2.4);
    expect(Math.abs(projectValue(700_000, 70, 8, breakEven).total)).toBeLessThan(0.6);
  });

  it("ignores the asking price", () => {
    const listing = { listing_id: "a", display_name: "A", address: "A", asking_price: 500_000, floor_area_sqm: 90, flat_type: "4 ROOM" };
    const fairPrice = { central_estimate: 510_000, remaining_lease_months_used: 840 };
    expect(standardGain(valueInputs({ ...listing, asking_price: 900_000 }, fairPrice))).toBe(standardGain(valueInputs(listing, fairPrice)));
  });

  it("measures the purchase against the price paid", () => {
    const { value, total } = projectValue(529_000, 58, 10, 2.4);
    expect(purchaseGain(529_000, value, 10).total).toBe(total);
    expect(purchaseGain(548_000, value, 10).total).toBeLessThan(0);
    expect(purchaseGain(100, 121, 2)).toEqual({ total: 21, yearly: 10 });
  });

  it("uses the lease behind the estimate when the listing has none", () => {
    const listing = { listing_id: "a", display_name: "A", address: "A", asking_price: 500_000, floor_area_sqm: 90, flat_type: "4 ROOM" };
    expect(valueInputs(listing, { central_estimate: 510_000, remaining_lease_months_used: 1140 })).toEqual({ estimate: 510_000, leaseYears: 95 });
    expect(valueInputs(listing, { status: "INSUFFICIENT_EVIDENCE" })).toEqual({ estimate: null, leaseYears: null });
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
