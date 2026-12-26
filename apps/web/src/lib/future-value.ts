// The projection behind the "Investment potential" card and priority. Mirrors
// apps/api/app/engines/future_value.py: keep the lease table and the assumptions in step with it.
import type { FairPriceData, SessionListing } from "./api";

export const FUTURE_VALUE_NAME = "Investment potential";

export const STANDARD_YEARS = 10;
/** The furthest the card looks ahead. */
export const MAX_YEARS = 15;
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

export type ValueFlat = { id: string; name: string; estimate: number | null; leaseYears: number | null; asking?: number | null };

const leaseValue = (years: number) => LEASE_VALUE[Math.min(MAX_LEASE, Math.round(years)) - MIN_LEASE];
/** A fraction as a percentage with one decimal. */
export const toPercent = (fraction: number) => Math.round(fraction * 1000) / 10;

/** The estimate and lease the projection needs, or null where one is missing. */
export function valueInputs(listing: SessionListing | undefined, fairPrice: FairPriceData | undefined) {
  const estimate = fairPrice && fairPrice.status !== "INSUFFICIENT_EVIDENCE" ? fairPrice.final_estimate ?? fairPrice.central_estimate ?? null : null;
  // The estimate may rest on a lease worked out from the block, which the listing lacks.
  const months = fairPrice?.remaining_lease_months_used ?? listing?.remaining_lease_months;
  return {
    estimate: estimate !== null && estimate > 0 ? estimate : null,
    leaseYears: months != null ? months / 12 : fairPrice?.remaining_lease_years_used ?? listing?.remaining_lease_years ?? null,
  };
}

/** True when the lease would fall below the shortest one we can value. */
export const leaseTooShort = (leaseYears: number | null, years = STANDARD_YEARS) => leaseYears !== null && leaseYears - years < MIN_LEASE;

/**
 * Projects the market estimate forward and splits the gain into the market and the shorter lease.
 * The asking price is left out on purpose: the Market estimate card and priority cover it, and
 * `purchaseGain` shows what it does to the buyer's own result.
 */
export function projectValue(estimate: number, leaseYears: number, years: number, growthPercent: number) {
  const leaseChange = leaseValue(leaseYears - years) / leaseValue(leaseYears);
  const grown = (1 + growthPercent / 100) ** years;
  const total = toPercent(grown * leaseChange - 1);
  const market = toPercent(grown - 1);
  return {
    value: estimate * grown * leaseChange,
    total,
    market,
    // The remainder, so the parts always add up to the total shown.
    lease: Math.round((total - market) * 10) / 10,
    yearly: toPercent((grown * leaseChange) ** (1 / years) - 1),
    /** The yearly market growth that makes up for the shorter lease. */
    breakEven: toPercent((1 / leaseChange) ** (1 / years) - 1),
  };
}

export type ValuePoint = { year: number; value: number; market: number };

/**
 * The flat's value at the end of each year, and what it would be with market growth alone. The
 * gap between the two is what the shorter lease costs. Stops when the lease gets too short.
 */
export function valuePath(estimate: number, leaseYears: number, growthPercent: number): ValuePoint[] {
  const points: ValuePoint[] = [];
  for (let year = 0; year <= MAX_YEARS && !leaseTooShort(leaseYears, year); year += 1) {
    const market = estimate * (1 + growthPercent / 100) ** year;
    points.push({ year, market, value: (market * leaseValue(leaseYears - year)) / leaseValue(leaseYears) });
  }
  return points;
}

/** Says in words why the value rises or falls: market growth against the shorter lease. */
export function growthAgainstLease({ market, lease, total }: { market: number; lease: number; total: number }) {
  if (lease >= 0) return "The shorter lease makes no real difference yet, so the value follows the market.";
  if (market < 0) return "The market is falling and the lease is getting shorter, so both pull the value down.";
  if (market === 0) return "The market isn’t growing, so nothing makes up for the shorter lease.";
  if (total === 0) return "Market growth and the shorter lease cancel out, so the value stays the same.";
  return total > 0
    ? "Market growth adds more than the shorter lease takes away, so the value rises."
    : "The shorter lease takes away more than market growth adds, so the value falls.";
}

/** What the buyer gains on the price paid if the flat later sells for `value`, in percent. */
export function purchaseGain(paid: number, value: number, years: number) {
  return { total: toPercent(value / paid - 1), yearly: toPercent((value / paid) ** (1 / years) - 1) };
}

/** Projected gain on the market estimate after 10 years in an average market, in percent. */
export function standardGain({ estimate, leaseYears }: Pick<ValueFlat, "estimate" | "leaseYears">) {
  if (estimate === null || leaseYears === null || leaseTooShort(leaseYears)) return null;
  return projectValue(estimate, leaseYears, STANDARD_YEARS, STANDARD_GROWTH).total;
}
