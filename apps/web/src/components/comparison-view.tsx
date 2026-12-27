"use client";

import { findMissingResults, missingResultSentence } from "@/lib/missing-results";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";

import type { ComparisonResponse, SessionListing } from "@/lib/api";
import { benchmarksEnabled, measurementFor } from "@/lib/location-benchmarks";
import { TIE_THRESHOLD } from "@/lib/methodology-scoring";
import { buildTrips } from "@/lib/trips";
import { FUTURE_VALUE_NAME, leaseTooShort, valueInputs } from "@/lib/future-value";
import { standardNetGain } from "@/lib/purchase";
import { currentPriorities } from "@/lib/priorities";
import { FutureValueCard } from "@/components/future-value-card";
import { DrivingSection } from "@/components/driving-section";
import { FairPriceSection } from "@/components/fair-price-section";
import { NearbyAmenities, useAmenities } from "@/components/nearby-amenities";
import { SchoolsSection } from "@/components/schools-section";
import { TransportSection } from "@/components/transport-section";
import { TripsCard } from "@/components/trips-card";
import { formatValuationDifference, resolveAskingPrice } from "@/lib/fair-price";
import { displayScore, formatDisplayScore } from "@/lib/public-transport";
import { displayDrivingScore, formatDrivingScore } from "@/lib/driving";
import { AMENITY_GROUPS } from "@/lib/nearby-amenities";
import { DRIVING_MEASURES, TRANSPORT_MEASURES, groupPct, topBottomLabel, tonesFor, type Tone } from "@/components/result-cards";
import { toneClass } from "@/lib/percentile-labels";

interface Props {
  data: ComparisonResponse;
  /** Called when the buyer picks other priorities here. Left out for samples. */
  onPriorities?: (priorities: string[]) => void;
  /** The comparison whose trips can be added to and changed. Left out for samples and the demo. */
  tripsSessionId?: string;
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
  FAIR_PRICE: "Value for money",
  SPACE: "Space",
  LEASE: "Remaining lease",
  PUBLIC_TRANSPORT: "Public transport connectivity",
  DRIVING: "Driving connectivity",
  SCHOOLS: "School access",
  FUTURE_VALUE: FUTURE_VALUE_NAME,
};

function MarkedValue({ mark, children }: { mark: Tone; children: ReactNode }) {
  if (!mark) return <span className="font-medium text-slate-900">{children}</span>;
  return (
    <span className={`font-semibold ${toneClass(mark)}`}>
      <span className="sr-only">{{ better: "Better: ", middle: "In between: ", worse: "Weaker: " }[mark]}</span>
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

function formatSchoolDistance(distanceKm: number | null | undefined) {
  if (typeof distanceKm !== "number" || !Number.isFinite(distanceKm)) return "—";
  if (distanceKm < 1) return `${Math.round(distanceKm * 1000)} m`;
  return `${Math.round(distanceKm * 100) / 100} km`;
}

function budgetDifferenceClass(value: unknown) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount === 0) return "text-slate-700";
  return amount > 0 ? "text-green-700" : "text-red-700";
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

export function ComparisonView({ data, session, onPriorities, tripsSessionId }: Props) {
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
  const savedPriorities = session?.buyer_profile?.priorities ?? [];
  const priorities = currentPriorities(savedPriorities).filter((value) => PRIORITY_NAMES[value]);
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

  const WEIGHTS = [0.45, 0.35, 0.2];
  const [chosen, setChosen] = useState<string[]>(priorities);
  const [atFirst] = useState(priorities);
  // The API's own ranking is for the priorities saved when it was asked, so once the buyer picks here, rank here.
  const [picked, setPicked] = useState(false);
  const scoreSet = (id: string): Record<string, number> => {
    const entry = data.preference_scores.find((score) => score.listing_id === id);
    return entry?.all_priority_scores ?? entry?.sub_scores ?? {};
  };
  const canRerank = data.preference_scores.some((score) => Object.keys(score.all_priority_scores ?? {}).length > 0);
  // The API ranked the flats on the saved priorities, which may hold one we have since replaced.
  const changed = picked || chosen.join("|") !== savedPriorities.filter((value) => PRIORITY_NAMES[value] || currentPriorities([value])[0] !== value).join("|");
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
  const pick = (next: string[]) => { setChosen(next); setPicked(true); onPriorities?.(next); };
  const toggle = (priority: string) => { if (chosen.includes(priority)) pick(chosen.filter((item) => item !== priority)); else if (chosen.length < 3) pick([...chosen, priority]); };

  const bench = useBenchmarks ? locationBenchmarks : {};
  const flats = useMemo(() => {
    const listings = new Map((session?.listings ?? []).map((listing) => [listing.listing_id, listing]));
    return [...new Set(data.immediate_metrics.map((metric) => metric.listing_id))].map((id) => {
      const name = listings.get(id)?.display_name ?? id.slice(0, 8);
      return { id, name, address: listings.get(id)?.address || name };
    });
  }, [data, session]);
  const trips = useMemo(() => buildTrips(data, [...new Set(data.immediate_metrics.map((metric) => metric.listing_id))], session?.buyer_profile?.important_locations ?? []), [data, session]);
  // Choosing a flat in one section opens it in every section.
  const [open, setOpen] = useState(0);
  const opened = { flats, open: Math.min(open, flats.length - 1), onOpen: setOpen };
  const { data: walkable } = useAmenities(flats, "walk", flats.length > 0);
  const places = flats.map((_, index) => { const found = walkable?.flats[index]; return found ? AMENITY_GROUPS.reduce((total, group) => total + found.groups[group].within, 0) : null; });
  const transportKeys = TRANSPORT_MEASURES.map((measure) => measure.key);
  const drivingKeys = DRIVING_MEASURES.map((measure) => measure.key);

  const valueFlats = listingIds.map((id) => ({ id, name: nameOf(id), ...valueInputs(listingsById[id], data.fair_price_by_listing[id]), asking: metricNumber(id, "asking_price") }));
  const netGains = valueFlats.map(standardNetGain);

  type Line = { key: string; label: ReactNode; values: Array<number | null>; higherIsBetter: boolean; show: (id: string, index: number) => ReactNode; note?: (id: string) => ReactNode };
  const priceLines: Line[] = [
    { key: "asking_price", label: "Asking price", values: listingIds.map((id) => metricNumber(id, "asking_price")), higherIsBetter: false, show: (id) => formatCurrency(metricNumber(id, "asking_price")), note: (id) => <span className={budgetDifferenceClass(byListingMetric(id, "budget_difference")?.raw_value)}>{formatBudgetDifference(byListingMetric(id, "budget_difference")?.raw_value)}</span> },
    { key: "price_per_sqm", label: "Price per sqm", values: listingIds.map((id) => metricNumber(id, "price_per_sqm")), higherIsBetter: false, show: (id) => formatCurrency(metricNumber(id, "price_per_sqm")) },
    { key: "vs_estimate", label: <a href="#sec-fair-price">Asking price vs our estimate</a>, values: listingIds.map(valuationPercent), higherIsBetter: false, show: (id) => { const pct = valuationPercent(id); return pct === null ? "Estimate unavailable" : `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`; }, note: (id) => { const estimate = formatFiniteCurrency(data.fair_price_by_listing[id]?.central_estimate); return estimate ? `Estimate ${estimate}` : null; } },
    // Coloured by gain or loss, not by the better flat, so a smaller loss never looks like a gain.
    { key: "net_gain", label: <a href="#sec-value">Net gain</a>, values: [], higherIsBetter: true, show: (_, index) => { const gain = netGains[index]; return gain === null ? "Not available" : <span className={`font-semibold ${toneClass(gain > 0 ? "better" : gain < 0 ? "worse" : null)}`}>{gain < 0 ? "−" : gain > 0 ? "+" : ""}{formatCurrency(Math.abs(gain))}</span>; }, note: (id) => { const index = listingIds.indexOf(id); return netGains[index] !== null ? "if you sell after 10 years" : leaseTooShort(valueFlats[index].leaseYears) ? "Under 50 years of lease left" : null; } },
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
      label: <a href="#sec-transport">Public transport connectivity</a>,
      values: transportPct.some((pct) => pct !== null) ? transportPct : listingIds.map(transportScore),
      higherIsBetter: true,
      show: (id, index) => topBottomLabel(transportPct[index]) ?? fallbackText(id, "transport"),
      note: (id) => partialNote(id, "transport") ?? (transportPct[listingIds.indexOf(id)] !== null ? "of HDB blocks" : null),
    },
    {
      key: "driving",
      label: <a href="#sec-driving">Driving connectivity</a>,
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
    ...trips.map((trip): Line => {
      const minutes = (id: string) => trip.values.find((value) => value.listingId === id)?.minutes ?? null;
      return {
        key: `journey-${trip.id}`,
        label: <a href="#sec-trips">To {trip.label}, {dayTimeLabel(trip.dayType, trip.time)}</a>,
        values: listingIds.map(minutes),
        higherIsBetter: false,
        show: (id: string) => { const value = minutes(id); return value === null ? "Unavailable" : `${value} min`; },
        note: () => (trip.mode === "DRIVING" ? "by car" : "by public transport"),
      };
    }),
  ];
  if (drivingFirst) glanceLines.splice(0, 2, glanceLines[1], glanceLines[0]);
  const groups: Array<{ title: string; lines: Line[] }> = [
    { title: "Price and space", lines: priceLines },
    { title: "At a glance", lines: glanceLines },
  ];

  const transportCard = <TransportSection key="transport" {...opened} benchmarks={bench} rollups={data.transport_by_listing} />;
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
            {chosen.join("|") !== atFirst.join("|") && <button type="button" className="text-sm font-semibold text-teal-700 hover:underline" onClick={() => pick(atFirst)}>Reset</button>}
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
                  const marks = tonesFor(line.values, line.higherIsBetter);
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
          Green is the better flat on each line, red the weaker{listingIds.length > 2 ? ", and amber is in between" : ""}.{netGains.some((gain) => gain !== null) ? " Net gain is green for a gain and red for a loss." : ""}{transportPct.some((pct) => pct !== null) || drivingPct.some((pct) => pct !== null) ? " \"Top 32%\" means the block does better than 68% of HDB blocks in Singapore." : ""} Tap an underlined name to jump to its section.
        </p>
      </section>

      <div className="space-y-5">
        {flats.length > 0 && <FairPriceSection
          {...opened}
          listings={session?.listings ?? []}
          fairPrice={data.fair_price_by_listing}
          status={data.fair_price_status}
        />}

        <FutureValueCard flats={valueFlats} />

        {flats.length > 0 && (drivingFirst ? [drivingCard, transportCard] : [transportCard, drivingCard])}

        {flats.length > 0 && <NearbyAmenities {...opened} />}

        {showSchools && flats.length > 0 && (
          <SchoolsSection {...opened} assessments={data.schools_by_listing ?? {}} chosen={selectedSchools} />
        )}

        <TripsCard
          {...opened}
          trips={trips}
          sessionId={tripsSessionId}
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
