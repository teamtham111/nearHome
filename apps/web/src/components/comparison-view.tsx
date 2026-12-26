"use client";

import { findMissingResults, missingResultSentence } from "@/lib/missing-results";
import Link from "next/link";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";

import type { ComparisonResponse, FairPriceComparable, FairPriceData, SessionListing } from "@/lib/api";
import { benchmarksEnabled, measurementFor } from "@/lib/location-benchmarks";
import { TIE_THRESHOLD } from "@/lib/methodology-scoring";
import { buildTrips } from "@/lib/trips";
import { FUTURE_VALUE_NAME, leaseTooShort, standardGain, valueInputs } from "@/lib/future-value";
import { FutureValueCard } from "@/components/future-value-card";
import { DrivingSection } from "@/components/driving-section";
import { FairPriceSection } from "@/components/fair-price-section";
import { NearbyAmenities, useAmenities } from "@/components/nearby-amenities";
import { SchoolsSection } from "@/components/schools-section";
import { TransportSection } from "@/components/transport-section";
import { TripsCard } from "@/components/trips-card";
import {
  buildComparableReason,
  buildConfidenceExplanation,
  buildFilterSummary,
  buildPriceExplanation,
  buildValuationLimitations,
  comparableLeaseDisplay,
  comparableDate,
  displayedComparables,
  eligibleComparableCount,
  fairPriceModelDisplayName,
  formatValuationDifference,
  getComparableMatchLabel,
  getHumanReadableEvidenceSource,
  leaseDisplay,
  getPriceAssessment,
  resolveAskingPrice,
} from "@/lib/fair-price";
import { displayScore, formatDisplayScore } from "@/lib/public-transport";
import { displayDrivingScore, formatDrivingScore } from "@/lib/driving";
import { measuredWalks } from "@/lib/check-a-place";
import { AMENITY_GROUPS } from "@/lib/nearby-amenities";
import { CheckAPlace } from "@/components/check-a-place";
import { DRIVING_MEASURES, TRANSPORT_MEASURES, groupPct, topBottomLabel } from "@/components/result-cards";

interface Props {
  data: ComparisonResponse;
  /** Where "Change them" goes: the session page, which has the priorities. */
  editHref?: string;
  session?: {
    listings: SessionListing[];
    buyer_profile?: {
      main_transport_mode: string;
      max_budget?: number;
      priorities?: string[];
      schools_matter: boolean;
      named_schools?: string[];
      named_school?: string | null;
      important_locations?: Array<{ important_location_id: string; label: string; formatted_address?: string | null; transport_mode?: string | null; is_complete?: boolean }>;
    } | null;
  };
}

function formatCurrency(value: unknown) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return `$${Math.round(Number(value)).toLocaleString("en-SG")}`;
}

function formatFiniteCurrency(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? `$${Math.round(value).toLocaleString("en-SG")}`
    : null;
}

const PRIORITY_NAMES: Record<string, string> = {
  AFFORDABILITY: "Price vs budget",
  SPACE: "Space",
  LEASE: "Lease left",
  PUBLIC_TRANSPORT: "Public transport",
  DRIVING: "Driving",
  SCHOOLS: "Schools",
  FAIR_PRICE: "Fair price",
  FUTURE_VALUE: FUTURE_VALUE_NAME,
};

type Mark = "better" | "worse" | null;

/**
 * Marks the best value on a line better (green) and the worst weaker (red). Equal values, and lines
 * where fewer than two flats have a value, get no mark.
 */
export function markLine(values: Array<number | null | undefined>, higherIsBetter: boolean): Mark[] {
  const known = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (known.length < 2) return values.map(() => null);
  const best = higherIsBetter ? Math.max(...known) : Math.min(...known);
  const worst = higherIsBetter ? Math.min(...known) : Math.max(...known);
  if (best === worst) return values.map(() => null);
  return values.map((value) => (typeof value !== "number" || !Number.isFinite(value) ? null : value === best ? "better" : value === worst ? "worse" : null));
}

function MarkedValue({ mark, children }: { mark: Mark; children: ReactNode }) {
  if (!mark) return <span className="font-medium text-slate-900">{children}</span>;
  return (
    <span className={`font-semibold ${mark === "better" ? "text-[var(--better)]" : "text-[var(--worse)]"}`}>
      <span className="sr-only">{mark === "better" ? "Better: " : "Weaker: "}</span>
      {children}
    </span>
  );
}

function dayTimeLabel(dayType: string, time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  const suffix = hours >= 12 ? "pm" : "am";
  const hour12 = hours % 12 || 12;
  const clock = minutes ? `${hour12}:${String(minutes).padStart(2, "0")} ${suffix}` : `${hour12} ${suffix}`;
  return `${dayType === "WEEKEND" ? "weekend" : "weekday"} ${clock}`;
}

function formatBudgetDifference(value: unknown) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  const amount = Number(value);
  const absolute = `$${Math.round(Math.abs(amount)).toLocaleString("en-SG")}`;
  if (amount > 0) return `${absolute} under budget`;
  if (amount < 0) return `${absolute} over budget`;
  return "At budget";
}

type SchoolAssessment = ComparisonResponse["schools_by_listing"][string];

function formatSchoolDistance(distanceKm: number | null | undefined) {
  if (typeof distanceKm !== "number" || !Number.isFinite(distanceKm)) return "—";
  if (distanceKm < 1) return `${Math.round(distanceKm * 1000)} m`;
  return `${Math.round(distanceKm * 100) / 100} km`;
}

function isSchoolAssessmentAvailable(assessment: SchoolAssessment | undefined) {
  if (!assessment) return false;
  return !["missing_input", "unavailable", "error"].includes(assessment.score_status ?? "");
}

function schoolAccessRating(assessment: SchoolAssessment) {
  const withinOneKm = assessment.schools_within_1km ?? 0;
  const withinTwoKm = assessment.schools_within_2km ?? 0;
  if (withinOneKm >= 2 || (assessment.score ?? 0) >= 30) {
    return { label: "Strong school access", className: "bg-green-100 text-green-800", tone: "strong" as const };
  }
  if (withinOneKm >= 1 || withinTwoKm >= 2) {
    return { label: "Moderate school access", className: "bg-amber-100 text-amber-800", tone: "moderate" as const };
  }
  if (withinTwoKm > 0) {
    return { label: "Limited nearby access", className: "bg-slate-100 text-slate-700", tone: "limited" as const };
  }
  return { label: "Limited nearby access", className: "bg-slate-100 text-slate-700", tone: "none" as const };
}

function schoolsComparisonWinner(
  listingIds: string[],
  byListing: Record<string, SchoolAssessment>,
) {
  const assessed = listingIds
    .map((listingId) => ({ listingId, assessment: byListing[listingId] }))
    .filter((entry): entry is { listingId: string; assessment: SchoolAssessment } => isSchoolAssessmentAvailable(entry.assessment));
  if (assessed.length < 2) return null;
  const ranked = [...assessed].sort((a, b) => {
    const oneKmDifference = (b.assessment.schools_within_1km ?? 0) - (a.assessment.schools_within_1km ?? 0);
    if (oneKmDifference) return oneKmDifference;
    const twoKmDifference = (b.assessment.schools_within_2km ?? 0) - (a.assessment.schools_within_2km ?? 0);
    if (twoKmDifference) return twoKmDifference;
    return (a.assessment.nearest_school_distance_km ?? Infinity) - (b.assessment.nearest_school_distance_km ?? Infinity);
  });
  const [winner, runnerUp] = ranked;
  const hasMoreWithinOneKm = (winner.assessment.schools_within_1km ?? 0) > (runnerUp.assessment.schools_within_1km ?? 0);
  const hasMoreWithinTwoKm = (winner.assessment.schools_within_2km ?? 0) > (runnerUp.assessment.schools_within_2km ?? 0);
  const nearestDifference = (runnerUp.assessment.nearest_school_distance_km ?? Infinity) - (winner.assessment.nearest_school_distance_km ?? Infinity);
  return hasMoreWithinOneKm || hasMoreWithinTwoKm || nearestDifference >= 0.1 ? winner : null;
}

function NearbySchoolsPanel({
  listingIds,
  listingNames,
  byListing,
  selectedSchools,
  isDemo = false,
}: {
  listingIds: string[];
  listingNames: Record<string, string>;
  byListing: Record<string, SchoolAssessment>;
  selectedSchools: string[];
  isDemo?: boolean;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const winner = schoolsComparisonWinner(listingIds, byListing);
  const availableAssessments = listingIds.map((id) => byListing[id]).filter(isSchoolAssessmentAvailable);
  const unmatchedSchools = selectedSchools.filter((school) =>
    availableAssessments.length > 0 && availableAssessments.every((assessment) => {
      if (assessment.matched_named_schools && school in assessment.matched_named_schools) {
        return assessment.matched_named_schools[school] === null;
      }
      return assessment.named_school_distances_km?.[school] === null;
    }),
  );

  return (
    <div>
      <p className="text-xs text-slate-500">{isDemo ? "Illustrative school counts and distances for this walkthrough; these are not live location results." : "Approximate distances based on the current MOE reference snapshot. Distance does not guarantee admission, registration priority or eligibility."}</p>
      <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3" aria-live="polite">
        {winner ? (
          <>
            <p className="font-semibold text-slate-900">Better for nearby schools: {listingNames[winner.listingId] ?? winner.listingId.slice(0, 8)}</p>
            <p className="mt-1 text-sm text-slate-700">
              {winner.assessment.schools_within_1km ?? 0} schools are within 1 km{winner.assessment.nearest_school_distance_km != null ? `, with the nearest approximately ${formatSchoolDistance(winner.assessment.nearest_school_distance_km)} away.` : "."}
            </p>
          </>
        ) : availableAssessments.length === 0 ? (
          <>
            <p className="font-semibold text-slate-900">Nearby-school access is not assessed</p>
            <p className="mt-1 text-sm text-slate-700">Run enrichment after listing coordinates and the MOE reference data are available.</p>
          </>
        ) : (
          <>
            <p className="font-semibold text-slate-900">Similar nearby-school access</p>
            <p className="mt-1 text-sm text-slate-700">The available school counts and nearest-school distances do not show a clear advantage.</p>
          </>
        )}
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {listingIds.map((id) => {
          const assessment = byListing[id];
          const isAvailable = isSchoolAssessmentAvailable(assessment);
          const detailsId = `nearby-school-list-${id}`;
          if (!isAvailable) {
            return (
              <article key={id} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <h4 className="font-semibold text-slate-900">{listingNames[id] ?? id.slice(0, 8)}</h4>
                <p className="mt-2 font-medium text-slate-700">Not assessed</p>
                <p className="mt-1 text-sm text-slate-600">{assessment?.missing_reasons?.join("; ") ?? "Run enrichment to calculate nearby schools."}</p>
              </article>
            );
          }
          const rating = schoolAccessRating(assessment);
          const nearbySchools = assessment.nearby_schools ?? [];
          const matchedOfficialNames = new Set(Object.values(assessment.matched_named_schools ?? {}).filter((name): name is string => Boolean(name)));
          const isWinner = winner?.listingId === id;
          return (
            <article key={id} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h4 className="font-semibold text-slate-900">{listingNames[id] ?? id.slice(0, 8)}</h4>
                {isWinner && <span className="rounded-full bg-green-100 px-2 py-1 text-xs font-semibold text-green-800">Stronger</span>}
              </div>
              <p className={`mt-2 inline-flex rounded-full px-2 py-1 text-sm font-medium ${rating.className}`}>{rating.label}</p>
              {assessment.score != null && <p className="mt-2 text-sm font-medium text-slate-700">{isDemo ? "Illustrative access score" : "Access score"}: {Math.round(assessment.score)}/100</p>}
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <dt className="text-slate-600">Within 1 km</dt><dd className="font-semibold text-slate-900">{assessment.schools_within_1km ?? 0}</dd>
                <dt className="text-slate-600">Within 2 km</dt><dd className="font-semibold text-slate-900">{assessment.schools_within_2km ?? 0} total</dd>
                {assessment.nearest_school_distance_km != null && <><dt className="text-slate-600">Nearest</dt><dd className="font-semibold text-slate-900">{formatSchoolDistance(assessment.nearest_school_distance_km)}</dd></>}
              </dl>
              {selectedSchools.length > 0 && (
                <div className="mt-4 rounded-lg border border-teal-100 bg-teal-50/60 p-3" data-demo-id={id === listingIds[0] ? "comparison-named-schools" : undefined}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-teal-800">Schools you chose</p>
                  <ul className="mt-2 space-y-2 text-sm">
                    {selectedSchools.map((school) => {
                      const distance = assessment.named_school_distances_km?.[school];
                      const within = distance != null && distance <= 2;
                      return (
                        <li key={school} className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-slate-900">{school}</span>
                          {distance == null ? (
                            <span className="text-slate-600">Distance unavailable</span>
                          ) : (
                            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${within ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>
                              {formatSchoolDistance(distance)} · {within ? "Within 2 km" : "Beyond 2 km"}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {nearbySchools.length === 0 ? (
                <p className="mt-4 text-sm text-slate-600">No nearby schools found</p>
              ) : (
                <>
                  <button
                    type="button"
                    className="mt-4 flex min-h-11 w-full items-center justify-between rounded-lg border border-slate-300 px-3 text-left text-sm font-medium text-slate-800 hover:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:ring-offset-2"
                    aria-expanded={Boolean(expanded[id])}
                    aria-controls={detailsId}
                    onClick={() => setExpanded((current) => ({ ...current, [id]: !current[id] }))}
                  >
                    <span>{expanded[id] ? "Hide" : "View"} {nearbySchools.length} nearby schools</span>
                    <span aria-hidden="true" className={`transition-transform ${expanded[id] ? "rotate-180" : ""}`}>⌄</span>
                  </button>
                  {expanded[id] && (
                    <div id={detailsId} className="mt-3 border-t border-slate-100 pt-3">
                      <ul className="space-y-2 text-sm">
                        {nearbySchools.map((school) => (
                          <li key={`${school.school_name}-${school.distance_km}`} className="flex items-start justify-between gap-3">
                            <span><span className="font-medium text-slate-900">{school.school_name}</span>{school.level ? <span className="ml-1 text-slate-500">· {humanizeLabel(school.level.toLowerCase())}</span> : null}{matchedOfficialNames.has(school.school_name) ? <span className="ml-2 rounded bg-teal-50 px-1.5 py-0.5 text-xs text-teal-800">Selected</span> : null}</span>
                            <span className="shrink-0 text-slate-700">{formatSchoolDistance(school.distance_km)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </article>
          );
        })}
      </div>
      {unmatchedSchools.length > 0 && (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3" role="alert">
          <p className="font-medium text-amber-900">⚠ We could not match {unmatchedSchools.length} selected school{unmatchedSchools.length === 1 ? "" : "s"}</p>
          <p className="mt-1 text-sm text-amber-800">{unmatchedSchools.join(" · ")}</p>
          <a className="mt-2 inline-block text-sm font-medium text-teal-800 underline" href="#buyer-profile">Review selected school names</a>
        </div>
      )}
    </div>
  );
}

function budgetDifferenceClass(value: unknown) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount === 0) return "text-slate-700";
  return amount > 0 ? "text-green-700" : "text-red-700";
}

function humanizeLabel(value: string) {
  return value.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function FairPricePanel({
  listingIds,
  listingNames,
  listings,
  fairPriceByListing,
  status,
}: {
  listingIds: string[];
  listingNames: Record<string, string>;
  listings: SessionListing[];
  fairPriceByListing: Record<string, FairPriceData>;
  status: string;
}) {
  if (status === "AWAITING_ENRICHMENT" || status === "NOT_STARTED") {
    return (
      <p className="mt-2 text-sm text-slate-600">
        {status === "NOT_STARTED"
          ? "Run enrichment to calculate fair-price estimates."
          : "Awaiting transaction enrichment."}{" "}
        This is an analytical estimate, not an official HDB valuation.
      </p>
    );
  }

  const listingById = Object.fromEntries(listings.map((listing) => [listing.listing_id, listing]));

  return (
    <div className="mt-4 space-y-3">
      {listingIds.map((id) => {
        const fp = fairPriceByListing[id];
        const listing = listingById[id];
        if (!fp) {
          return (
            <div key={id} className="rounded-lg border border-slate-200 bg-white p-3">
              <h4 className="font-medium">{listingNames[id] ?? id.slice(0, 8)}</h4>
              <p className="text-sm text-slate-500">No fair-price data yet</p>
            </div>
          );
        }
        if (fp.status === "INSUFFICIENT_EVIDENCE") {
          return (
            <div key={id} className="rounded-lg border border-amber-200 bg-amber-50 p-3">
              <h4 className="font-medium">{listingNames[id] ?? id.slice(0, 8)}</h4>
              <p className="mt-1 text-sm text-amber-800">No reliable estimate is available yet.</p>
              <p className="mt-1 text-xs text-amber-700">
                {buildConfidenceExplanation(fp)}
              </p>
            </div>
          );
        }
        const askingPrice = resolveAskingPrice(listing, fp);
        const difference = formatValuationDifference(askingPrice, fp.central_estimate);
        const assessment = getPriceAssessment(difference.percentage);
        const priceExplanation = buildPriceExplanation(askingPrice, fp, difference);
        const strongestComparables = displayedComparables(fp);
        const limitations = buildValuationLimitations(fp, listing);
        return (
          <details key={id} className="rounded-lg border border-slate-200 bg-white p-3">
            <summary className="cursor-pointer list-none rounded focus:outline-none focus:ring-2 focus:ring-teal-600">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h4 className="font-medium">{listingNames[id] ?? id.slice(0, 8)}</h4>
                  <p className="mt-1 text-sm text-slate-700">
                    <span className="font-semibold">Estimated value: {formatCurrency(fp.central_estimate)}</span>
                    <span className="mx-2 text-slate-400">·</span>
                    {difference.kind === "unavailable" ? "Asking price unavailable" : `Asking price: ${formatCurrency(askingPrice)}`}
                  </p>
                  <p className="mt-1 text-sm font-medium text-slate-800">{difference.label}</p>
                  <p className="mt-1 text-sm text-slate-700">{assessment?.label ?? "Assessment unavailable"}</p>
                </div>
                <span className="text-sm text-teal-700">See valuation evidence</span>
              </div>
              <p className="mt-2 text-xs text-slate-600">
                Likely range: {fp.range_low != null && fp.range_high != null ? `${formatCurrency(fp.range_low)} – ${formatCurrency(fp.range_high)}` : "Unavailable"}
                <span className="mx-2 text-slate-400">·</span>
                Confidence: {fp.confidence ? fp.confidence.toLowerCase() : "unavailable"}
              </p>
            </summary>
            <div className="mt-4 space-y-5 border-t border-slate-100 pt-4">
              <section aria-labelledby={`valuation-summary-${id}`}>
                <h5 id={`valuation-summary-${id}`} className="text-base font-semibold">Estimated market value</h5>
                <p className="mt-1 text-lg font-semibold">{formatCurrency(fp.central_estimate)}</p>
                <p className="mt-1 text-sm text-slate-700">
                  Likely range: {fp.range_low != null && fp.range_high != null ? `${formatCurrency(fp.range_low)} – ${formatCurrency(fp.range_high)}` : "Unavailable"}
                </p>
                <div className="mt-3 overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left">
                        <th className="px-2 py-2 font-medium">Asking price</th>
                        <th className="px-2 py-2 font-medium">Difference from estimate</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="px-2 py-2">{difference.kind === "unavailable" ? "Unavailable" : formatCurrency(askingPrice)}</td>
                        <td className="px-2 py-2">{difference.label}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <h6 className="mt-4 font-semibold">{assessment?.label ?? "Pricing assessment unavailable"}</h6>
                {priceExplanation && <p className="mt-1 text-sm text-slate-700">{priceExplanation}</p>}
                {assessment && <p className="mt-1 text-sm text-slate-600">{assessment.explanation}</p>}
                <p className="mt-3 text-sm font-medium">Confidence: {fp.confidence ? fp.confidence.toLowerCase() : "unavailable"}</p>
                <p className="mt-1 text-sm text-slate-600">{buildConfidenceExplanation(fp)}</p>
              </section>

              <section aria-labelledby={`why-estimate-${id}`}>
                <h5 id={`why-estimate-${id}`} className="text-base font-semibold">Why this estimate?</h5>
                <p className="mt-1 text-sm text-slate-700">{buildFilterSummary(fp, listing)}</p>
                <div className="mt-3 overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <tbody>
                      <tr className="border-b border-slate-100"><th className="px-2 py-2 text-left font-medium">Town</th><td className="px-2 py-2">{fp.town ?? "Not confirmed"}</td></tr>
                      <tr className="border-b border-slate-100"><th className="px-2 py-2 text-left font-medium">Flat type</th><td className="px-2 py-2">{listing?.flat_type ?? "Not provided"}</td></tr>
                      <tr className="border-b border-slate-100"><th className="px-2 py-2 text-left font-medium">Flat model</th><td className="px-2 py-2">{fp.flat_model_used ?? listing?.flat_model ?? "Not provided"}</td></tr>
                      <tr className="border-b border-slate-100"><th className="px-2 py-2 text-left font-medium">Estimated remaining lease</th><td className="px-2 py-2">{leaseDisplay(fp, listing)}</td></tr>
                      <tr><th className="px-2 py-2 text-left font-medium">Storey</th><td className="px-2 py-2">{listing?.storey_range ?? "Not provided"}</td></tr>
                    </tbody>
                  </table>
                </div>
              </section>

              <section aria-labelledby={`property-info-${id}`}>
                <h5 id={`property-info-${id}`} className="text-base font-semibold">Property information</h5>
                <div className="mt-2 space-y-1 text-sm text-slate-700">
                  <p><strong>Estimated remaining lease:</strong> {leaseDisplay(fp, listing)}</p>
                  {fp.remaining_lease_estimate?.lease_commencement_year != null && <p><strong>Lease commenced:</strong> {fp.remaining_lease_estimate.lease_commencement_year}</p>}
                  <p><strong>Source:</strong> {getHumanReadableEvidenceSource(fp.remaining_lease_estimate?.source ?? fp.remaining_lease_source)}</p>
                  {(fp.remaining_lease_estimate?.as_of_date ?? fp.remaining_lease_as_of_date) && <p><strong>Data checked:</strong> {fp.remaining_lease_estimate?.as_of_date ?? fp.remaining_lease_as_of_date}</p>}
                </div>
              </section>

              <section aria-labelledby={`comparables-${id}`}>
                <h5 id={`comparables-${id}`} className="text-base font-semibold">Similar recent transactions</h5>
                {strongestComparables.length > 0 ? (
                  <>
                    <p className="mt-1 text-sm text-slate-600">
                      {fp.method === "FIVE_TRANSACTION_AVERAGE"
                        ? `Average resale price across these ${strongestComparables.length} recent nearby transactions.`
                        : `${strongestComparables.length} closest match${strongestComparables.length === 1 ? "" : "es"} shown from ${eligibleComparableCount(fp)?.toLocaleString("en-SG") ?? "the eligible"} eligible record${eligibleComparableCount(fp) === 1 ? "" : "s"}. These examples provide market context; the estimate is not calculated by averaging only these ${strongestComparables.length} transactions.`}
                    </p>
                    <ComparableTable comparables={strongestComparables} listing={listing} />
                    <details className="mt-3">
                      <summary className="cursor-pointer text-sm text-teal-700">How these were selected · How the estimate works</summary>
                      <p className="mt-2 text-sm text-slate-600">
                        {fp.method === "FIVE_TRANSACTION_AVERAGE"
                          ? "The comparison value is the arithmetic average of the five recent nearby sales shown above. It is a reference point, not an official valuation, and does not adjust for floor, renovation or other property-specific differences."
                          : `${fairPriceModelDisplayName(fp) ? `This ${fairPriceModelDisplayName(fp)} estimate is generated from patterns in historical HDB resale transactions.` : "This estimate is generated from patterns in historical HDB resale transactions."} The transactions shown here are the ${strongestComparables.length} closest recent matches and are provided to help you judge whether the estimate appears reasonable. They are not the only records considered by the valuation system, and the estimate is not calculated by simply averaging these transactions.`}
                      </p>
                    </details>
                  </>
                ) : (
                  <p className="mt-1 text-sm text-slate-600">No comparable transactions are available for display.</p>
                )}
              </section>

              {limitations.length > 0 && (
                <section aria-labelledby={`limitations-${id}`}>
                  <h5 id={`limitations-${id}`} className="text-base font-semibold">What could affect the valuation?</h5>
                  <div className="mt-2 space-y-3">
                    {limitations.map((limitation) => (
                      <div key={limitation.title}>
                        <h6 className="font-medium">{limitation.title}</h6>
                        <p className="mt-1 text-sm text-slate-600">{limitation.description}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </details>
        );
      })}
      <p className="text-xs text-slate-500">NearHome never presents fair price as an official HDB valuation.</p>
    </div>
  );
}

function ComparableTable({ comparables, listing }: { comparables: FairPriceComparable[]; listing: SessionListing | undefined }) {
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left">
            <th className="px-2 py-2 font-medium">Transaction</th>
            <th className="px-2 py-2 font-medium">Sale price</th>
            <th className="px-2 py-2 font-medium">Floor area</th>
            <th className="px-2 py-2 font-medium">Remaining lease</th>
            <th className="px-2 py-2 font-medium">Storey</th>
            <th className="px-2 py-2 font-medium">Similarity</th>
          </tr>
        </thead>
        <tbody>
          {comparables.map((comparable, index) => (
            <tr key={String(comparable.transaction_id ?? `${comparable.transaction_date}-${comparable.block}-${index}`)} className="border-b border-slate-100 align-top">
              <td className="px-2 py-2">
                {comparable.address ?? `${comparable.block ?? "—"} ${comparable.street ?? ""}`.trim()} · {comparableDate(comparable)}
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-teal-700">Why this is comparable</summary>
                  <p className="mt-1 text-xs text-slate-600">{buildComparableReason(comparable, listing)}</p>
                </details>
              </td>
              <td className="px-2 py-2">{comparable.resale_price != null ? formatCurrency(comparable.resale_price) : "Unavailable"}</td>
              <td className="px-2 py-2">{comparable.floor_area_sqm != null ? `${comparable.floor_area_sqm} sqm` : "Not available"}</td>
              <td className="px-2 py-2">{comparableLeaseDisplay(comparable)}</td>
              <td className="px-2 py-2">{comparable.storey_range ?? "Not available"}</td>
              <td className="px-2 py-2">{getComparableMatchLabel(comparable.similarity)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ResultSection({
  headingId,
  demoId,
  title,
  description,
  defaultOpen,
  children,
}: {
  headingId: string;
  demoId?: string;
  title: string;
  description: string;
  defaultOpen: boolean;
  children: ReactNode;
}) {
  return (
    <details data-demo-id={demoId} className="nh-card group" open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center gap-4 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1">
          <h3 id={headingId} className="text-lg font-semibold">{title}</h3>
          <p className="mt-0.5 text-sm text-slate-600">{description}</p>
        </div>
        <svg className="h-5 w-5 shrink-0 text-teal-700 transition-transform group-open:rotate-180" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </summary>
      <section className="mt-4" aria-labelledby={headingId}>{children}</section>
    </details>
  );
}

export function ComparisonView({ data, session, editHref }: Props) {
  const listingIds = [...new Set(data.immediate_metrics.map((m) => m.listing_id))];
  const listingNames = Object.fromEntries(
    (session?.listings ?? []).map((l) => [l.listing_id, l.display_name]),
  );
  const listingsById = Object.fromEntries(
    (session?.listings ?? []).map((listing) => [listing.listing_id, listing]),
  );

  const byListingMetric = (listingId: string, metric: string) =>
    data.immediate_metrics.find((m) => m.listing_id === listingId && m.metric_name === metric);

  const enrichmentFallback = (listingId: string, enrichmentType: string) => {
    const status = data.enrichment_summary.find(
      (run) => run.listing_id === listingId && run.enrichment_type === enrichmentType,
    )?.status;
    if (status === "FAILED" || status === "ERROR") return "Unavailable";
    if (status === "RUNNING" || status === "QUEUED") return "Still calculating";
    return "Unavailable";
  };

  // LOCATION_BENCHMARK_DISPLAY=on replaces the "/100" scores with saved
  // Singapore/town block comparisons; "shadow" and "off" keep today's display.
  const useBenchmarks = benchmarksEnabled(data);
  const locationBenchmarks = data.location_benchmarks_by_listing ?? {};

  const rec = data.recommendation;
  // Driving is always shown; the transport choice only decides what comes first.
  const drivingFirst = session?.buyer_profile?.main_transport_mode === "MAINLY_DRIVING";
  const publicTransitJourneys = data.journey_results.filter((journey) => journey.mode !== "DRIVING");
  const showSchools = session?.buyer_profile?.schools_matter === true;
  const observations = data.observations ?? [];
  const recommendationId = rec?.recommended_listing_id;

  const detailsOpen = data.demo_mode;
  const selectedSchools = session?.buyer_profile?.named_schools?.length
    ? session.buyer_profile.named_schools
    : session?.buyer_profile?.named_school ? [session.buyer_profile.named_school] : [];
  const priorityFit = (listingId: string) =>
    data.preference_scores.find((score) => score.listing_id === listingId)?.overall_fit_score;
  const fits = listingIds.map((id) => priorityFit(id)).filter((fit): fit is number => typeof fit === "number");
  const sortedFits = [...fits].sort((a, b) => b - a);
  const fitGap = sortedFits.length >= 2 ? sortedFits[0] - sortedFits[1] : null;
  const tooClose = Boolean(rec?.is_tie) || (fitGap !== null && fitGap <= TIE_THRESHOLD);
  const priorities = (session?.buyer_profile?.priorities ?? []).filter((value) => PRIORITY_NAMES[value]);
  const nameOf = (id: string) => listingNames[id] ?? id.slice(0, 8);

  const metricNumber = (id: string, metric: string) => {
    const value = byListingMetric(id, metric)?.raw_value;
    return value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value);
  };
  const valuationPercent = (id: string) => {
    const fairPrice = data.fair_price_by_listing[id];
    if (!fairPrice || fairPrice.status === "INSUFFICIENT_EVIDENCE" || formatFiniteCurrency(fairPrice.central_estimate) === null) return null;
    return formatValuationDifference(resolveAskingPrice(listingsById[id], fairPrice), fairPrice.central_estimate).percentage;
  };
  const transportScore = (id: string) => displayScore(data.transport_by_listing[id]?.unrounded_score ?? data.transport_by_listing[id]?.display_score).roundedScore;
  const drivingScore = (id: string) => displayDrivingScore(data.driving_by_listing[id]?.unrounded_score ?? data.driving_by_listing[id]?.display_score).roundedScore;

  const locations = session?.buyer_profile?.important_locations ?? [];
  const WEIGHTS = [0.45, 0.35, 0.2];
  const [chosen, setChosen] = useState<string[]>(priorities);
  const scoreSet = (id: string): Record<string, number> => {
    const entry = data.preference_scores.find((score) => score.listing_id === id);
    return entry?.all_priority_scores ?? entry?.sub_scores ?? {};
  };
  const canRerank = data.preference_scores.some((score) => Object.keys(score.all_priority_scores ?? {}).length > 0);
  const changed = chosen.join("|") !== priorities.join("|");
  const liveFit = (id: string) => {
    const scores = scoreSet(id);
    let total = 0;
    let weight = 0;
    chosen.forEach((priority, index) => {
      if (typeof scores[priority] === "number") { total += scores[priority] * WEIGHTS[index]; weight += WEIGHTS[index]; }
    });
    return weight ? total / weight : null;
  };
  const liveFits = listingIds.map((id) => ({ id, fit: liveFit(id) })).filter((entry): entry is { id: string; fit: number } => entry.fit !== null).sort((a, b) => b.fit - a.fit);
  const liveGap = liveFits.length >= 2 ? liveFits[0].fit - liveFits[1].fit : null;
  const bestId = changed ? (liveFits[0]?.id ?? null) : recommendationId ?? null;
  const isClose = changed ? liveGap !== null && liveGap <= TIE_THRESHOLD : tooClose;
  // Only the flats within reach of the top score, so a clear loser on a longer list isn't named.
  const fitOf = (id: string) => (changed ? liveFit(id) : priorityFit(id)) ?? null;
  const topFit = Math.max(...listingIds.map((id) => fitOf(id) ?? Number.NEGATIVE_INFINITY));
  const closeIds = listingIds.filter((id) => { const fit = fitOf(id); return fit !== null && topFit - fit <= TIE_THRESHOLD; });
  // Flats that fail a must-have are never scored, so they have no entry and nothing is "missing" for them.
  const scoredIds = listingIds.filter((id) => data.preference_scores.some((score) => score.listing_id === id));
  const missingResults = findMissingResults(scoredIds, chosen, scoreSet);
  // After a re-rank, judge the priorities now picked, not the ones the comparison was saved with.
  const isProvisional = changed
    ? missingResults.length > 0
    : Boolean(rec?.is_provisional);
  // The priorities on which the best match scores strictly higher than every other flat.
  const wonPriorities = isClose || !bestId ? [] : chosen.filter((priority) => {
    const own = scoreSet(bestId)[priority];
    const others = listingIds.filter((id) => id !== bestId).map((id) => scoreSet(id)[priority]);
    // A flat with no result for this priority could still be better, so make no claim.
    return typeof own === "number" && others.length > 0 && others.every((score) => typeof score === "number" && own > score);
  });
  // An API that doesn't score this priority yet would make the chip do nothing.
  const isOffered = (priority: string) => priority !== "FUTURE_VALUE" || priorities.includes(priority) || listingIds.some((id) => typeof scoreSet(id)[priority] === "number");
  const toggle = (priority: string) => setChosen((current) => current.includes(priority) ? current.filter((item) => item !== priority) : current.length >= 3 ? current : [...current, priority]);

  const bench = useBenchmarks ? locationBenchmarks : {};
  const flats = useMemo(() => {
    const listings = new Map((session?.listings ?? []).map((listing) => [listing.listing_id, listing]));
    return [...new Set(data.immediate_metrics.map((metric) => metric.listing_id))].map((id) => {
      const name = listings.get(id)?.display_name ?? id.slice(0, 8);
      return { id, name, address: listings.get(id)?.address || name };
    });
  }, [data, session]);
  // Choosing a flat in one section opens it in every section.
  const [open, setOpen] = useState(0);
  const opened = { flats, open: Math.min(open, flats.length - 1), onOpen: setOpen };
  const { data: walkable } = useAmenities(flats, "walk", flats.length > 0);
  const places = flats.map((_, index) => { const found = walkable?.flats[index]; return found ? AMENITY_GROUPS.reduce((total, group) => total + found.groups[group].within, 0) : null; });
  const transportKeys = TRANSPORT_MEASURES.map((measure) => measure.key);
  const drivingKeys = DRIVING_MEASURES.map((measure) => measure.key);

  const valueFlats = listingIds.map((id) => ({ id, name: nameOf(id), ...valueInputs(listingsById[id], data.fair_price_by_listing[id]) }));
  const gains = valueFlats.map(standardGain);

  type Line = { key: string; label: ReactNode; values: Array<number | null>; higherIsBetter: boolean; show: (id: string, index: number) => ReactNode; note?: (id: string) => ReactNode };
  const priceLines: Line[] = [
    { key: "asking_price", label: "Asking price", values: listingIds.map((id) => metricNumber(id, "asking_price")), higherIsBetter: false, show: (id) => formatCurrency(metricNumber(id, "asking_price")), note: (id) => <span className={budgetDifferenceClass(byListingMetric(id, "budget_difference")?.raw_value)}>{formatBudgetDifference(byListingMetric(id, "budget_difference")?.raw_value)}</span> },
    { key: "price_per_sqm", label: "Price per sqm", values: listingIds.map((id) => metricNumber(id, "price_per_sqm")), higherIsBetter: false, show: (id) => formatCurrency(metricNumber(id, "price_per_sqm")) },
    { key: "vs_estimate", label: <a href="#sec-fair-price">Asking vs fair price estimate</a>, values: listingIds.map(valuationPercent), higherIsBetter: false, show: (id) => { const pct = valuationPercent(id); return pct === null ? "Estimate unavailable" : `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`; }, note: (id) => { const estimate = formatFiniteCurrency(data.fair_price_by_listing[id]?.central_estimate); return estimate ? `Estimate ${estimate}` : null; } },
    { key: "future_value", label: <a href="#sec-value">Gain after 10 years</a>, values: gains, higherIsBetter: true, show: (_, index) => { const gain = gains[index]; return gain === null ? "Not available" : `${gain < 0 ? "−" : "+"}${Math.abs(gain).toFixed(1)}%`; }, note: (id) => { const index = listingIds.indexOf(id); return gains[index] !== null ? "on the asking price, middle market" : leaseTooShort(valueFlats[index].leaseYears) ? "Under 50 years of lease left" : null; } },
    { key: "floor_area", label: "Floor area", values: listingIds.map((id) => metricNumber(id, "floor_area_sqm")), higherIsBetter: true, show: (id) => { const v = metricNumber(id, "floor_area_sqm"); return v === null ? "—" : `${Math.round(v)} sqm`; } },
    { key: "lease", label: "Remaining lease", values: listingIds.map((id) => metricNumber(id, "remaining_lease_years")), higherIsBetter: true, show: (id) => { const v = metricNumber(id, "remaining_lease_years"); return v === null ? "Not provided" : `${Math.round(v)} years`; }, note: (id) => (listingsById[id]?.remaining_lease_source === "hdb_block_completion_year" ? "Estimated from build year" : null) },
  ];
  const partialNote = (id: string, kind: "transport" | "driving") => {
    const rollup = kind === "transport" ? data.transport_by_listing[id] : data.driving_by_listing[id];
    // Parking is never assessed at the moment, so on its own it must not flag every flat.
    const missing = (rollup?.excluded_components ?? []).filter((name) => name !== "parking_convenience");
    return rollup && !rollup.is_complete && missing.length > 0 ? <span className="text-amber-800">Partial result</span> : null;
  };
  const fallbackText = (id: string, kind: "transport" | "driving") => {
    const rollup = kind === "transport" ? data.transport_by_listing[id] : data.driving_by_listing[id];
    const score = kind === "transport" ? displayScore(rollup?.unrounded_score ?? rollup?.display_score) : displayDrivingScore(rollup?.unrounded_score ?? rollup?.display_score);
    if (!rollup || score.roundedScore === null) return enrichmentFallback(id, kind === "transport" ? "PUBLIC_TRANSPORT" : "DRIVING_ACCESS");
    return `${kind === "transport" ? formatDisplayScore(score) : formatDrivingScore(score)} · ${score.rating ?? "Not assessed"}`;
  };
  const transportPct = listingIds.map((id) => groupPct(bench[id], transportKeys));
  const drivingPct = listingIds.map((id) => groupPct(bench[id], drivingKeys));
  const roadMinutes = (id: string) => {
    const measurement = measurementFor(bench[id], "drive_major_road_baseline_minutes");
    return measurement?.value_status === "measured" && typeof measurement.value === "number" ? measurement.value : null;
  };
  const glanceLines: Line[] = [
    {
      key: "transport",
      label: <a href="#sec-transport">Public transport</a>,
      values: transportPct.some((pct) => pct !== null) ? transportPct : listingIds.map(transportScore),
      higherIsBetter: true,
      show: (id, index) => topBottomLabel(transportPct[index]) ?? fallbackText(id, "transport"),
      note: (id) => partialNote(id, "transport") ?? (transportPct[listingIds.indexOf(id)] !== null ? "of HDB blocks" : null),
    },
    {
      key: "driving",
      label: <a href="#sec-driving">Driving</a>,
      values: drivingPct.some((pct) => pct !== null) ? drivingPct : listingIds.map(drivingScore),
      higherIsBetter: true,
      show: (id, index) => topBottomLabel(drivingPct[index]) ?? fallbackText(id, "driving"),
      note: (id) => partialNote(id, "driving") ?? (roadMinutes(id) !== null ? `${Math.round(roadMinutes(id) as number)} min to a major road` : null),
    },
    ...(places.some((count) => count !== null) ? [{
      key: "amenities",
      label: <a href="#sec-amenities">Nearby amenities</a>,
      values: places,
      higherIsBetter: true,
      show: (_: string, index: number) => (places[index] === null ? "Block not found" : `${places[index]} places`),
      note: (id: string) => (places[listingIds.indexOf(id)] === null ? null : "within a 15 min walk"),
    }] : []),
    ...(showSchools ? selectedSchools.map((school): Line => {
      const distance = (id: string) => { const value = data.schools_by_listing?.[id]?.named_school_distances_km?.[school]; return typeof value === "number" ? value : null; };
      return {
        key: `school-${school}`,
        label: <a href="#sec-schools">{school}</a>,
        values: listingIds.map(distance),
        higherIsBetter: false,
        show: (id) => (distance(id) === null ? "Distance unavailable" : formatSchoolDistance(distance(id))),
        note: (id) => (distance(id) === null ? null : (distance(id) as number) <= 1 ? "within 1 km" : (distance(id) as number) <= 2 ? "within 2 km" : "beyond 2 km"),
      };
    }) : []),
    ...locations.flatMap((location): Line[] => {
      const journeys = publicTransitJourneys.filter((journey) => journey.important_location_id === location.important_location_id);
      if (!journeys.length) return [];
      const minutes = (id: string) => {
        const journey = journeys.find((item) => item.listing_id === id);
        return journey?.status === "AVAILABLE" && journey.duration_minutes != null ? journey.duration_minutes : null;
      };
      return [{
        key: `journey-${location.important_location_id}`,
        label: <a href="#sec-trips">To {location.label}, {dayTimeLabel(journeys[0].requested_day_type, journeys[0].requested_time_local)}</a>,
        values: listingIds.map(minutes),
        higherIsBetter: false,
        show: (id: string) => { const value = minutes(id); return value === null ? "Unavailable" : `${Math.round(value)} min`; },
        note: () => "by public transport",
      }];
    }),
  ];
  if (drivingFirst) glanceLines.splice(0, 2, glanceLines[1], glanceLines[0]);
  const groups: Array<{ title: string; lines: Line[] }> = [
    { title: "Price and space", lines: priceLines },
    { title: "At a glance", lines: glanceLines },
  ];

  const placeFlats = flats.map((flat) => ({ ...flat, walks: measuredWalks(data.transport_by_listing[flat.id]) }));
  const transportCard = (
    <TransportSection key="transport" {...opened} benchmarks={bench} rollups={data.transport_by_listing}>
      <CheckAPlace flats={placeFlats} />
    </TransportSection>
  );
  const drivingCard = <DrivingSection key="driving" {...opened} benchmarks={bench} rollups={data.driving_by_listing} />;

  return (
    <div className="space-y-7">
      <section data-demo-id="comparison-results" className="rounded-2xl bg-[var(--pine-dark)] p-6 text-[var(--surface)] sm:p-8" aria-labelledby="decision-overview-heading" aria-live="polite">
        <p className="text-sm font-semibold text-[var(--pine-on)]">{isClose ? "Too close to call" : "Best match"}</p>
        <h3 id="decision-overview-heading" className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
          {isClose
            ? (closeIds.length > 1 ? closeIds : listingIds).map(nameOf).join(" and ")
            : bestId ? nameOf(bestId) : "No best match yet"}
        </h3>
        {chosen.length === 0 && <p className="mt-2 text-[var(--pine-on)]">Pick a priority to see a best match.</p>}
        {wonPriorities.length > 0 && (
          <ul className="nh-won" aria-label="Priorities it wins on">
            {wonPriorities.map((priority) => <li key={priority}><span aria-hidden="true">✓</span> {PRIORITY_NAMES[priority]}</li>)}
          </ul>
        )}
        {missingResults.length > 0 ? (
          <ul className="mt-3 space-y-1 text-sm font-semibold text-[var(--warn-mid)]" aria-label="Missing results">
            {missingResults.map((item) => (
              <li key={item.listingId}>{missingResultSentence(nameOf(item.listingId), item.priorities.map((priority) => PRIORITY_NAMES[priority]), item.unranked)}</li>
            ))}
          </ul>
        ) : isProvisional && <p className="mt-3 text-sm font-semibold text-[var(--warn-mid)]">Some results are still missing.</p>}
      </section>

      {canRerank ? (
        <div className="nh-rc-chips" data-demo-id="comparison-priorities">
          <p className="text-sm text-slate-700"><span className="font-semibold text-slate-900">Your priorities.</span> Tap to change them; the best match updates straight away. Pick up to 3, most important first.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {Object.keys(PRIORITY_NAMES).filter(isOffered).map((value) => {
              const index = chosen.indexOf(value);
              const full = index < 0 && chosen.length >= 3;
              return (
                <button key={value} type="button" className="nh-chip" aria-pressed={index >= 0} disabled={full} onClick={() => toggle(value)}>
                  {index >= 0 && <span className="nh-chip-badge" aria-hidden="true">{index + 1}</span>}
                  {PRIORITY_NAMES[value]}
                </button>
              );
            })}
            {changed && <button type="button" className="text-sm font-semibold text-teal-700 hover:underline" onClick={() => setChosen(priorities)}>Reset</button>}
          </div>
        </div>
      ) : priorities.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold text-slate-900">Your priorities:</span>
          {priorities.map((value, index) => (
            <span key={value} className="nh-chip pointer-events-none" aria-pressed="true">
              <span className="nh-chip-badge" aria-hidden="true">{index + 1}</span>
              {PRIORITY_NAMES[value]}
            </span>
          ))}
          {editHref && (
            <Link href={editHref} className="font-semibold text-teal-700 hover:underline">Change them</Link>
          )}
        </div>
      )}

      <section data-demo-id="comparison-price" className="nh-card overflow-hidden !p-0" aria-labelledby="price-heading">
        <h3 id="price-heading" className="sr-only">Every measure side by side</h3>
        <div className="overflow-x-auto">
          <table role="table" className="nh-rc-table min-w-full text-sm" style={{ "--flats": listingIds.length } as CSSProperties}>
            <thead>
              <tr role="row" className="nh-rc-table-flats border-b border-slate-200 text-left align-bottom">
                <th role="columnheader" scope="col" className="sticky left-0 bg-[var(--surface)] px-4 py-3 font-medium text-slate-600">Measure</th>
                {listingIds.map((id) => (
                  <th key={id} role="columnheader" scope="col" className={`${listingIds.length > 2 ? "min-w-48" : "min-w-28 sm:min-w-48"} px-4 py-3`}>
                    <span className="block font-semibold text-slate-900">{nameOf(id)}</span>
                    {id === bestId && !isClose && <span className="sr-only">Best match</span>}
                  </th>
                ))}
              </tr>
            </thead>
            {groups.map((group) => (
              <tbody key={group.title} data-demo-id={group.title === "At a glance" ? "comparison-glance" : undefined}>
                <tr role="row" className="nh-rc-table-group bg-[var(--paper)]">
                  <th role="rowheader" scope="colgroup" colSpan={listingIds.length + 1} className="px-4 py-2 text-left text-xs font-semibold text-slate-600">{group.title}</th>
                </tr>
                {group.lines.map((line) => {
                  const marks = markLine(line.values, line.higherIsBetter);
                  return (
                    <tr key={line.key} role="row" className="border-b border-slate-100 align-top">
                      <th role="rowheader" scope="row" className="sticky left-0 bg-[var(--surface)] px-4 py-3 text-left font-medium text-slate-700">{line.label}</th>
                      {listingIds.map((id, index) => (
                        <td key={id} role="cell" className="px-4 py-3">
                          <MarkedValue mark={marks[index]}>{line.show(id, index)}</MarkedValue>
                          {line.note && line.note(id) && <span className="mt-0.5 block text-xs text-slate-500">{line.note(id)}</span>}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
        <p className="border-t border-slate-200 px-4 py-3 text-xs text-slate-500">
          Green is the better flat on each line, red the weaker.{transportPct.some((pct) => pct !== null) || drivingPct.some((pct) => pct !== null) ? " \"Top 32%\" means the block does better than 68% of HDB blocks in Singapore." : ""} Tap an underlined name to jump to its section.
        </p>
      </section>

      <div className="space-y-5">
        {flats.length > 0 && <FairPriceSection
          {...opened}
          listings={session?.listings ?? []}
          fairPrice={data.fair_price_by_listing}
          status={data.fair_price_status}
          details={<FairPricePanel listingIds={listingIds} listingNames={listingNames} listings={session?.listings ?? []} fairPriceByListing={data.fair_price_by_listing} status={data.fair_price_status} />}
        />}

        <FutureValueCard flats={valueFlats} />

        {flats.length > 0 && (drivingFirst ? [drivingCard, transportCard] : [transportCard, drivingCard])}

        {flats.length > 0 && <NearbyAmenities {...opened} />}

        {showSchools && flats.length > 0 && (
          <SchoolsSection {...opened} assessments={data.schools_by_listing ?? {}} chosen={selectedSchools}>
            <details className="nh-rc-more">
              <summary>How the flats compare for schools</summary>
              <div className="mt-3">
                <NearbySchoolsPanel
                  listingIds={listingIds}
                  listingNames={listingNames}
                  byListing={data.schools_by_listing ?? {}}
                  selectedSchools={selectedSchools}
                  isDemo={data.demo_mode}
                />
              </div>
            </details>
          </SchoolsSection>
        )}

        <TripsCard
          trips={buildTrips(data, listingIds, locations)}
          listingIds={listingIds}
          nameOf={nameOf}
          timeLabel={(dayType, time) => { const label = dayTimeLabel(dayType, time); return `${label[0].toUpperCase()}${label.slice(1).replace(" ", ", ")}`; }}
        />

        {observations.length > 0 && (
          <ResultSection
            headingId="obs-heading"
            title="Your observations"
            description="Your own notes, shown as context and not used in scoring."
            defaultOpen={detailsOpen}
          >
            <ul className="space-y-2 text-sm">
              {observations.map((o) => (
                <li key={o.observation_id} className="rounded border border-slate-200 p-2">
                  <span className="font-medium">{listingNames[o.listing_id] ?? o.listing_id.slice(0, 8)}</span>
                  {" · "}
                  <span className="text-slate-600">{o.category}: {o.value_text}</span>
                  <span className="ml-2 text-xs text-amber-700">({o.verification_state})</span>
                </li>
              ))}
            </ul>
          </ResultSection>
        )}
      </div>

    </div>
  );
}
