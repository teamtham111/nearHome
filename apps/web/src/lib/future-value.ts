// The projection behind the "Investment potential" card and priority. Mirrors
// apps/api/app/engines/future_value.py: keep the lease table and the assumptions in step with it.
import type { FairPriceData, SessionListing } from "./api";
import { resolveAskingPrice } from "./fair-price";

export const FUTURE_VALUE_NAME = "Investment potential";

export const STANDARD_YEARS = 10;
/** Average yearly change of HDB's Resale Price Index from the 1996 peak to Q3 2026. */
export const STANDARD_GROWTH = 2.4;
/** Too few flats below this many years have sold to say what they are worth. */
export const MIN_LEASE = 40;
const MAX_LEASE = 98;

/** Relative value by years of lease left (98 years = 100), one entry per year from 40 to 98. */
const LEASE_VALUE = [
  45, 46.2, 47.3, 48.4, 49.6, 50.7, 51.9, 53.1, 54.2, 55.4,
  56.7, 57.9, 59.3, 60.7, 62.1, 63.5, 64.9, 66.2, 67.4, 68.5,
  69.4, 70.2, 70.9, 71.6, 72.3, 72.9, 73.5, 74, 74.6, 75.1,
  75.5, 75.9, 76.3, 76.6, 76.9, 77.2, 77.5, 77.8, 78.2, 78.6,
  79.1, 79.8, 80.6, 81.5, 82.6, 83.7, 84.9, 86.1, 87.4, 88.6,
  89.8, 91, 92.2, 93.5, 94.7, 96, 97.3, 98.6, 100,
];

export type ValueFlat = { id: string; name: string; estimate: number | null; asking: number | null; leaseYears: number | null };

const leaseValue = (years: number) => LEASE_VALUE[Math.min(MAX_LEASE, Math.round(years)) - MIN_LEASE];
/** A fraction as a percentage with one decimal. */
export const toPercent = (fraction: number) => Math.round(fraction * 1000) / 10;

/** The estimate, asking price and lease the projection needs, or null where one is missing. */
export function valueInputs(listing: SessionListing | undefined, fairPrice: FairPriceData | undefined) {
  const estimate = fairPrice && fairPrice.status !== "INSUFFICIENT_EVIDENCE" ? fairPrice.final_estimate ?? fairPrice.central_estimate ?? null : null;
  // The estimate may rest on a lease worked out from the block, which the listing lacks.
  const months = fairPrice?.remaining_lease_months_used ?? listing?.remaining_lease_months;
  return {
    estimate: estimate !== null && estimate > 0 ? estimate : null,
    asking: resolveAskingPrice(listing, fairPrice ?? {}),
    leaseYears: months != null ? months / 12 : fairPrice?.remaining_lease_years_used ?? listing?.remaining_lease_years ?? null,
  };
}

/** True when the lease would fall below the shortest one we can value. */
export const leaseTooShort = (leaseYears: number | null, years = STANDARD_YEARS) => leaseYears !== null && leaseYears - years < MIN_LEASE;

/** Splits the gain on the price paid into the price itself, the market and the shorter lease. */
export function projectValue(estimate: number, paid: number, leaseYears: number, years: number, growthPercent: number) {
  const leaseChange = leaseValue(leaseYears - years) / leaseValue(leaseYears);
  const grown = estimate * (1 + growthPercent / 100) ** years;
  const value = grown * leaseChange;
  const total = toPercent(value / paid - 1);
  const start = toPercent((estimate - paid) / paid);
  const lease = toPercent((value - grown) / paid);
  return {
    value,
    total,
    start,
    lease,
    // The remainder, so the parts always add up to the total shown.
    market: Math.round((total - start - lease) * 10) / 10,
    yearly: toPercent((value / paid) ** (1 / years) - 1),
    breakEven: toPercent((paid / estimate / leaseChange) ** (1 / years) - 1),
  };
}

/** Projected gain on the asking price after 10 years in an average market, in percent. */
export function standardGain({ estimate, asking, leaseYears }: Pick<ValueFlat, "estimate" | "asking" | "leaseYears">) {
  if (estimate === null || asking === null || leaseYears === null || leaseTooShort(leaseYears)) return null;
  return projectValue(estimate, asking, leaseYears, STANDARD_YEARS, STANDARD_GROWTH).total;
}
