import type { FairPriceComparable, FairPriceData, SessionListing } from "./api";

export type PriceDifferenceKind = "above" | "below" | "matches" | "unavailable";

export interface ValuationDifference {
  kind: PriceDifferenceKind;
  amount: number | null;
  percentage: number | null;
  label: string;
}

function finiteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function positiveNumber(value: unknown): number | null {
  const number = finiteNumber(value);
  return number !== null && number > 0 ? number : null;
}

function formatMoney(value: number): string {
  return `S$${Math.round(value).toLocaleString("en-SG")}`;
}

function formatPercent(value: number): string {
  return `${Math.abs(value).toFixed(1)}%`;
}

/**
 * The percentage uses the central estimate as its denominator. Asking price is
 * described relative to the estimate so signs and wording cannot conflict.
 */
export function formatValuationDifference(
  askingPrice: number | null | undefined,
  estimate: number | null | undefined,
): ValuationDifference {
  const asking = positiveNumber(askingPrice);
  const central = positiveNumber(estimate);
  if (asking === null || central === null) {
    return { kind: "unavailable", amount: null, percentage: null, label: "Asking price unavailable" };
  }

  const difference = asking - central;
  if (Math.abs(difference) < 0.5) {
    return { kind: "matches", amount: 0, percentage: 0, label: "Matches estimate" };
  }

  const percentage = (difference / central) * 100;
  const direction = difference > 0 ? "above" : "below";
  return {
    kind: difference > 0 ? "above" : "below",
    amount: Math.round(Math.abs(difference)),
    percentage,
    label: `${formatMoney(Math.abs(difference))} ${direction} estimate · ${formatPercent(percentage)}`,
  };
}

export function resolveAskingPrice(
  listing: SessionListing | undefined,
  fairPrice: FairPriceData,
): number | null {
  const direct = positiveNumber(listing?.asking_price);
  if (direct !== null) return direct;

  const central = positiveNumber(fairPrice.central_estimate);
  const difference = finiteNumber(fairPrice.asking_difference_dollars);
  return central !== null && difference !== null ? central + difference : null;
}

function formatMonth(value: string | undefined): string | null {
  if (!value) return null;
  const match = value.match(/^(\d{4})-(\d{2})/);
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-SG", { month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

export function displayedComparables(fairPrice: FairPriceData): FairPriceComparable[] {
  const source = fairPrice.displayed_comparables ?? fairPrice.comparables ?? [];
  return [...source]
    .sort((left, right) => {
      const similarityDifference = (finiteNumber(right.similarity) ?? -1) - (finiteNumber(left.similarity) ?? -1);
      if (similarityDifference !== 0) return similarityDifference;
      const dateDifference = String(right.transaction_date ?? right.month ?? "").localeCompare(String(left.transaction_date ?? left.month ?? ""));
      if (dateDifference !== 0) return dateDifference;
      return String(left.transaction_id ?? "").localeCompare(String(right.transaction_id ?? ""));
    })
    .slice(0, 10);
}

export function comparableDate(comparable: FairPriceComparable): string {
  return formatMonth(comparable.transaction_date ?? comparable.month) ?? "Date unavailable";
}
