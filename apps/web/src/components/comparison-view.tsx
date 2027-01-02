"use client";

import { findMissingResults, missingResultSentence } from "@/lib/missing-results";
import { useMemo, useState, type ReactNode } from "react";

import type { ComparisonResponse, SessionListing } from "@/lib/api";
import { benchmarksEnabled, measurementFor } from "@/lib/location-benchmarks";
import { TIE_THRESHOLD, journeyScore } from "@/lib/methodology-scoring";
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
import { DRIVING_MEASURES, TRANSPORT_MEASURES, groupPct, topBottomLabel } from "@/components/result-cards";
import { LaundryBlocks, SHIRT_WORDS, type Block, type Floor } from "@/components/laundry/blocks";
import { PriorityResults } from "@/components/laundry/priority-results";
import { flatName, flatType } from "@/lib/flat-name";

interface Props {
  data: ComparisonResponse;
  /** Called when the buyer picks other priorities here. Left out for samples. */
  onPriorities?: (priorities: string[]) => void;
  /** The comparison whose trips can be added to and changed. Left out for samples and the demo. */
  tripsSessionId?: string;
  /** Buttons that stand beside the best match. */
  actions?: ReactNode;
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

/** Nearby amenities has no score from the API: 20 places within a walk fill the line. */
const amenityScore = (places: number) => Math.min(100, places * 5);

/** "Work" reads as "Trip to work"; a place's own name keeps its capitals. */
const tripLabel = (label: string) => `Trip to ${/^(Work|Office|School|Home|Gym)$/.test(label) ? label.toLowerCase() : label}`;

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

export function ComparisonView({ data, session, onPriorities, tripsSessionId, actions }: Props) {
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
  // An API that doesn't score this priority yet would make the chip do nothing.
  const isOffered = (priority: string) => priority !== "FUTURE_VALUE" || priorities.includes(priority) || listingIds.some((id) => typeof scoreSet(id)[priority] === "number");
  const pick = (next: string[]) => { setChosen(next); setPicked(true); onPriorities?.(next); };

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

  const partialNote = (id: string, kind: "transport" | "driving") => {
    const rollup = kind === "transport" ? data.transport_by_listing[id] : data.driving_by_listing[id];
    // Parking is never assessed at the moment, so on its own it must not flag every flat.
    const missing = (rollup?.excluded_components ?? []).filter((name) => name !== "parking_convenience");
    return rollup && !rollup.is_complete && missing.length > 0 ? "Partial result" : null;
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
  const schoolCount = (id: string) => { const school = data.schools_by_listing?.[id]; return school?.schools_within_1km ?? school?.nearby_schools?.filter((item) => item.distance_km <= 1).length ?? null; };
  const schoolNote = (id: string) => {
    const near = selectedSchools.flatMap((school) => { const km = data.schools_by_listing?.[id]?.named_school_distances_km?.[school]; return typeof km === "number" ? [`${school.replace(/ School$/i, "")} is ${formatSchoolDistance(km)} away`] : []; });
    return near.length ? [...near.slice(0, 2), ...(near.length > 2 ? [`and ${near.length - 2} more below`] : [])].join(", ") : null;
  };
  const many = listingIds.length > 2;
  const floorOf = (key: string, label: string, priority: string | undefined, line: { section?: string; values: Array<number | null>; higherIsBetter: boolean; text: (id: string, index: number) => string; note?: (id: string, index: number) => string | null; score?: (value: number) => number }): Floor => ({
    key, label, priority, section: line.section, values: line.values, higherIsBetter: line.higherIsBetter,
    rank: priority ? chosen.indexOf(priority) : -1,
    text: listingIds.map(line.text),
    note: listingIds.map((id, index) => line.note?.(id, index) ?? null),
    score: listingIds.map((id, index) => {
      const value = line.values[index];
      if (priority === "PUBLIC_TRANSPORT" || priority === "DRIVING") return scoreSet(id)[priority] ?? null;
      // No shirts beside "Not available".
      if (value === null) return null;
      return priority ? scoreSet(id)[priority] ?? null : line.score?.(value) ?? null;
    }),
  });
  const areas = listingIds.map((id) => metricNumber(id, "floor_area_sqm"));
  const leases = listingIds.map((id) => metricNumber(id, "remaining_lease_years"));
  const transportFloor = floorOf("transport", PRIORITY_NAMES.PUBLIC_TRANSPORT, "PUBLIC_TRANSPORT", {
    section: "sec-transport", higherIsBetter: true,
    values: transportPct.some((pct) => pct !== null) ? transportPct : listingIds.map(transportScore),
    text: (id, index) => topBottomLabel(transportPct[index]) ?? fallbackText(id, "transport"),
    note: (id, index) => partialNote(id, "transport") ?? (transportPct[index] !== null ? "of HDB blocks" : null),
  });
  const drivingFloor = floorOf("driving", PRIORITY_NAMES.DRIVING, "DRIVING", {
    section: "sec-driving", higherIsBetter: true,
    values: drivingPct.some((pct) => pct !== null) ? drivingPct : listingIds.map(drivingScore),
    text: (id, index) => topBottomLabel(drivingPct[index]) ?? fallbackText(id, "driving"),
    note: (id) => partialNote(id, "driving") ?? (roadMinutes(id) !== null ? `${Math.round(roadMinutes(id) as number)} min to a major road` : null),
  });
  const floors: Floor[] = [
    floorOf("vs_estimate", PRIORITY_NAMES.FAIR_PRICE, "FAIR_PRICE", {
      section: "sec-fair-price", higherIsBetter: false, values: listingIds.map(valuationPercent),
      text: (id) => {
        const pct = valuationPercent(id);
        if (pct === null) return "Estimate unavailable";
        return many ? `${Math.abs(pct).toFixed(1)}% ${pct < 0 ? "below" : "above"}` : `${pct > 0 ? "+" : ""}${pct.toFixed(1)}% vs our estimate`;
      },
      note: (id) => { const estimate = formatFiniteCurrency(data.fair_price_by_listing[id]?.central_estimate); return estimate ? `Estimate ${estimate}` : null; },
    }),
    floorOf("net_gain", PRIORITY_NAMES.FUTURE_VALUE, "FUTURE_VALUE", {
      section: "sec-value", higherIsBetter: true, values: netGains,
      text: (_, index) => { const gain = netGains[index]; return gain === null ? "Not available" : `${gain < 0 ? "−" : gain > 0 ? "+" : ""}${formatCurrency(Math.abs(gain))}`; },
      note: (_, index) => (netGains[index] !== null ? "if you sell after 10 years" : leaseTooShort(valueFlats[index].leaseYears) ? "Under 50 years of lease left" : null),
    }),
    floorOf("floor_area", PRIORITY_NAMES.SPACE, "SPACE", { higherIsBetter: true, values: areas, text: (_, index) => { const area = areas[index]; return area === null ? "Not provided" : `${Math.round(area)} sqm`; } }),
    floorOf("lease", PRIORITY_NAMES.LEASE, "LEASE", {
      higherIsBetter: true, values: leases, text: (_, index) => { const years = leases[index]; return years === null ? "Not provided" : `${Math.round(years)} years`; },
      note: (id) => (listingsById[id]?.remaining_lease_source === "hdb_block_completion_year" ? "Estimated from build year" : null),
    }),
    ...(drivingFirst ? [drivingFloor, transportFloor] : [transportFloor, drivingFloor]),
    ...(showSchools || chosen.includes("SCHOOLS") ? [floorOf("school", PRIORITY_NAMES.SCHOOLS, "SCHOOLS", {
      section: showSchools ? "sec-schools" : undefined, higherIsBetter: true, values: listingIds.map(schoolCount),
      text: (id) => { const count = schoolCount(id); return count === null ? "Not available" : `${count} within 1 km`; }, note: schoolNote,
    })] : []),
    ...(places.some((count) => count !== null) ? [floorOf("amenities", "Nearby amenities", undefined, {
      section: "sec-amenities", higherIsBetter: true, values: places, score: amenityScore,
      text: (_, index) => (places[index] === null ? "Block not found" : `${places[index]} places`),
      note: (_, index) => (places[index] === null ? null : "within a 15 min walk"),
    })] : []),
    ...trips.map((trip) => {
      const minutes = listingIds.map((id) => trip.values.find((value) => value.listingId === id)?.minutes ?? null);
      return floorOf(`journey-${trip.id}`, tripLabel(trip.label), undefined, {
        section: "sec-trips", higherIsBetter: false, values: minutes, score: journeyScore,
        text: (_, index) => (minutes[index] === null ? "Unavailable" : `${minutes[index]} min`),
        note: () => `${trip.address ? `to ${trip.address.split(",")[0]}, ` : ""}${dayTimeLabel(trip.dayType, trip.time)}, ${trip.mode === "DRIVING" ? "by car" : "by public transport"}`,
      });
    }),
  // The buyer's priorities take the top floors, in their order.
  ].sort((a, b) => (a.rank < 0 ? 9 : a.rank) - (b.rank < 0 ? 9 : b.rank));

  const blocks: Block[] = listingIds.map((id) => ({
    id, name: nameOf(id), type: flatType(nameOf(id).split(" · ")[1] ?? listingsById[id]?.flat_type),
    head: <div className="ld-price"><em>{formatCurrency(metricNumber(id, "asking_price"))}</em><span>{formatBudgetDifference(byListingMetric(id, "budget_difference")?.raw_value)}</span><span>{formatCurrency(metricNumber(id, "price_per_sqm"))} per sqm</span></div>,
  }));
  const winner = isClose || chosen.length === 0 || !bestId ? -1 : listingIds.indexOf(bestId);
  const shortName = (id: string) => flatName(nameOf(id)).short;
  const scaleNotes = [places.some((count) => count !== null) ? "nearby amenities gets all ten shirts at 20 places" : null, trips.length ? `${trips.length > 1 ? "a trip" : tripLabel(trips[0].label).replace("Trip", "trip")} at 15 minutes or less` : null].filter(Boolean).join(", and ");

  const transportCard = <TransportSection key="transport" {...opened} benchmarks={bench} rollups={data.transport_by_listing} />;
  const drivingCard = <DrivingSection key="driving" {...opened} benchmarks={bench} rollups={data.driving_by_listing} />;

  return (
    <div className="space-y-7">
      <div className={`ld-top is-wide${many ? ` is-wide-${Math.min(4, listingIds.length)}` : ""}`}>
        <section data-demo-id="comparison-results" className="ld-verdict" aria-labelledby="decision-overview-heading">
          <p>{chosen.length === 0 ? "No priorities yet" : isClose ? "Too close to call" : "Best match"}</p>
          <h3 id="decision-overview-heading" aria-live="polite">
            {chosen.length === 0 ? "Pick what matters to you"
              : isClose ? (closeIds.length > 1 ? closeIds : listingIds).map(shortName).join(" and ")
                : bestId ? shortName(bestId) : "No best match yet"}
          </h3>
          {missingResults.length > 0 ? (
            <ul className="ld-missing" aria-label="Missing results">
              {missingResults.map((item) => (
                <li key={item.listingId}>{missingResultSentence(shortName(item.listingId), item.priorities.map((priority) => PRIORITY_NAMES[priority]), item.unranked)}</li>
              ))}
            </ul>
          ) : isProvisional && <p className="ld-missing">Some results are still missing.</p>}
          <PriorityResults
            choice={{ chosen, all: Object.keys(PRIORITY_NAMES).filter(isOffered), names: PRIORITY_NAMES, onPick: canRerank ? pick : undefined }}
            blocks={blocks}
            floors={floors}
            best={winner}
          />
          {actions && <div className="ld-actions">{actions}</div>}
        </section>

        <section data-demo-id="comparison-price" className="ld-first" aria-labelledby="price-heading">
          <h3 id="price-heading" className="sr-only">Every measure side by side</h3>
          {winner < 0 && <p className="ld-legend">{SHIRT_WORDS}</p>}
          <LaundryBlocks blocks={blocks} floors={floors} best={winner} />
          <p className="ld-key">
            On each line, green is the {many ? "best" : "better"} flat and red the {many ? "weakest" : "weaker"}.{scaleNotes ? ` ${scaleNotes[0].toUpperCase()}${scaleNotes.slice(1)}.` : ""} Your priorities come first.
          </p>
        </section>
      </div>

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
