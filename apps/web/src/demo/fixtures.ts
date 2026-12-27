import { SAMPLE_ROUTES } from "@/demo/trip-routes";
import { fairPriceScore, futureValueScore } from "@/lib/methodology-scoring";
import { valueInputs } from "@/lib/future-value";
import { standardNetGain } from "@/lib/purchase";

type DemoListing = {
  listing_id: string;
  display_name: string;
  address: string;
  asking_price: number;
  floor_area_sqm: number;
  flat_type: string;
  flat_model?: string;
  town?: string;
  remaining_lease_years: number;
  storey_range: string;
};

type DemoState = {
  profile_saved: boolean;
  buyer_profile: Record<string, unknown> | null;
  listings: DemoListing[];
  pending_listing: Record<string, unknown> | null;
  job_started: boolean;
  job_started_at?: number;
};

const key = "nearhome_interactive_demo_state";
const emptyState = (): DemoState => ({ profile_saved: false, buyer_profile: null, listings: [], pending_listing: null, job_started: false });

function getState(): DemoState {
  try {
    const value = localStorage.getItem(key);
    return value ? { ...emptyState(), ...JSON.parse(value) as DemoState } : emptyState();
  } catch {
    return emptyState();
  }
}

function saveState(state: DemoState) {
  localStorage.setItem(key, JSON.stringify(state));
}

// Picked to differ on every factor: a newer, cheaper and bigger flat far from the centre,
// against an older one next to an MRT interchange.
const listings = [
  { display_name: "470 Segar Road · 4-room", address: "Blk 470 Segar Road, Singapore", asking_price: 480000, floor_area_sqm: 90, flat_type: "4 ROOM", flat_model: "Premium Apartment", town: "BUKIT PANJANG", remaining_lease_years: 74, storey_range: "", image: "Segar" },
  { display_name: "206 Serangoon Central · 3-room", address: "Blk 206 Serangoon Central, Singapore", asking_price: 548000, floor_area_sqm: 64, flat_type: "3 ROOM", flat_model: "Simplified", town: "SERANGOON", remaining_lease_years: 58, storey_range: "", image: "Serangoon" },
];

// Real historical records from the repository's HDB transaction fixture, selected
// for nearby blocks with similar flat type, size and lease commencement.
const demoTransactionComparables = [
  [
    { transaction_id: "ingest-227561", transaction_date: "2026-12", block: "483", street: "SEGAR RD", town: "BUKIT PANJANG", flat_type: "4 ROOM", flat_model: "Premium Apartment", floor_area_sqm: 91, storey_range: "07 TO 09", remaining_lease: 74.92, resale_price: 502000, price_per_sqm: 5516.48 },
    { transaction_id: "ingest-227560", transaction_date: "2026-12", block: "476", street: "SEGAR RD", town: "BUKIT PANJANG", flat_type: "4 ROOM", flat_model: "Premium Apartment", floor_area_sqm: 91, storey_range: "07 TO 09", remaining_lease: 75, resale_price: 508000, price_per_sqm: 5582.42 },
    { transaction_id: "ingest-227557", transaction_date: "2026-11", block: "482", street: "SEGAR RD", town: "BUKIT PANJANG", flat_type: "4 ROOM", flat_model: "Premium Apartment", floor_area_sqm: 91, storey_range: "10 TO 12", remaining_lease: 75.08, resale_price: 520000, price_per_sqm: 5714.29 },
    { transaction_id: "ingest-227547", transaction_date: "2026-10", block: "470", street: "SEGAR RD", town: "BUKIT PANJANG", flat_type: "4 ROOM", flat_model: "Premium Apartment", floor_area_sqm: 90, storey_range: "13 TO 15", remaining_lease: 74.58, resale_price: 520000, price_per_sqm: 5777.78 },
    { transaction_id: "ingest-227538", transaction_date: "2026-09", block: "470", street: "SEGAR RD", town: "BUKIT PANJANG", flat_type: "4 ROOM", flat_model: "Premium Apartment", floor_area_sqm: 90, storey_range: "01 TO 03", remaining_lease: 74.67, resale_price: 488000, price_per_sqm: 5422.22 },
  ],
  [
    { transaction_id: "ingest-240717", transaction_date: "2026-10", block: "210", street: "SERANGOON CTRL", town: "SERANGOON", flat_type: "3 ROOM", flat_model: "Simplified", floor_area_sqm: 64, storey_range: "04 TO 06", remaining_lease: 58, resale_price: 518000, price_per_sqm: 8093.75 },
    { transaction_id: "ingest-240716", transaction_date: "2026-10", block: "206", street: "SERANGOON CTRL", town: "SERANGOON", flat_type: "3 ROOM", flat_model: "Simplified", floor_area_sqm: 64, storey_range: "10 TO 12", remaining_lease: 58.25, resale_price: 559988, price_per_sqm: 8749.81 },
    { transaction_id: "ingest-240715", transaction_date: "2026-09", block: "203", street: "SERANGOON CTRL", town: "SERANGOON", flat_type: "3 ROOM", flat_model: "Simplified", floor_area_sqm: 64, storey_range: "07 TO 09", remaining_lease: 58.33, resale_price: 568000, price_per_sqm: 8875 },
    { transaction_id: "ingest-240714", transaction_date: "2026-08", block: "201", street: "SERANGOON CTRL", town: "SERANGOON", flat_type: "3 ROOM", flat_model: "Simplified", floor_area_sqm: 64, storey_range: "04 TO 06", remaining_lease: 58.33, resale_price: 515000, price_per_sqm: 8046.88 },
    { transaction_id: "ingest-240713", transaction_date: "2026-08", block: "207", street: "SERANGOON CTRL", town: "SERANGOON", flat_type: "3 ROOM", flat_model: "Simplified", floor_area_sqm: 64, storey_range: "04 TO 06", remaining_lease: 58.75, resale_price: 482000, price_per_sqm: 7531.25 },
  ],
];

function demoFairPrice(listing: DemoListing, index: number) {
  const comparables = demoTransactionComparables[index].map((comparable) => ({
    ...comparable,
    address: `${comparable.block} ${comparable.street}`,
    remaining_lease_months: Math.round(comparable.remaining_lease * 12),
    age_months: Math.max(0, (2026 - Number(comparable.transaction_date.slice(0, 4))) * 12 + 12 - Number(comparable.transaction_date.slice(5, 7))),
  }));
  const prices = comparables.map((row) => row.resale_price);
  const estimate = Math.round(prices.reduce((total, price) => total + price, 0) / prices.length);
  return {
    status: "CALCULATED",
    central_estimate: estimate,
    final_estimate: estimate,
    range_low: Math.min(...prices),
    range_high: Math.max(...prices),
    confidence: "LOW",
    confidence_reasons: ["This estimate is the simple average of five recent transactions on nearby blocks. It does not adjust for floor, renovation or other property-specific differences."],
    comparables,
    displayed_comparables: comparables,
    eligible_transaction_count: comparables.length,
    warnings: ["This is a simple comparison with historical HDB resale prices, not a valuation."],
    remaining_lease_years_used: listing.remaining_lease_years,
    remaining_lease_source: "listing_unverified",
    remaining_lease_confidence: "LOW",
    remaining_lease_estimate: { display_value: `About ${listing.remaining_lease_years} years`, lease_commencement_year: 2026 - (99 - listing.remaining_lease_years), source: "listing_unverified", confidence: "LOW", is_estimated: true, as_of_date: "2026-12" },
    town: listing.town,
    flat_model_used: listing.flat_model ?? "Model A",
    method: "FIVE_TRANSACTION_AVERAGE",
  };
}

const illustrativeFactors = [
  { publicTransport: 15, driving: 14, schools: 85 },
  { publicTransport: 86, driving: 58, schools: 100 },
];

function scoreComponent(name: string, score: number, value: Record<string, unknown>, explanation: string, evidence: Array<Record<string, unknown>> = []) {
  return {
    name, value, score, weight: 0.25, status: "calculated" as const, explanation,
    strengths: [explanation], limitations: ["Illustrative walkthrough result; not a live location assessment."],
    evidence, source: "Illustrative walkthrough data", provenance: "illustrative demo fixture", confidence: "illustrative",
  };
}

function buildRollup(components: ReturnType<typeof scoreComponent>[]) {
  const score = Math.round(components.reduce((total, item) => total + item.score, 0) / components.length);
  return {
    overall_score: score, display_score: score, unrounded_score: score, is_complete: true,
    counts_toward_recommendation: true, coverage_ratio: 1,
    assessed_components: components.map((item) => item.name), excluded_components: [],
    warnings: ["Scores are illustrative walkthrough data."], components,
  };
}

function illustrativeTransport(index: number) {
  const segar = index === 0;
  return buildRollup([
    scoreComponent("access", segar ? 32 : 95, { selected_access_path: { access_mode: "direct_walk", station_name: segar ? "Segar LRT" : "Serangoon MRT", walk_to_boarding_stop_minutes: segar ? 7 : 6, station_entry_minutes: 3, total_expected_minutes: segar ? 10 : 9 } }, "The sample route walks to the nearest station."),
    scoreComponent("bus_coverage", segar ? 11 : 93, { direct_corridors: segar ? 2 : 14, one_transfer_new_corridors: segar ? 40 : 110 }, "Direct services and transfer options near the flat."),
    scoreComponent("mrt_reach", segar ? 5 : 97, {}, "Stations within reach of the nearest station.", [{ primary_station_name: segar ? "Segar LRT" : "Serangoon MRT", primary_station_lines: segar ? ["BPL"] : ["NEL", "CCL"], zero_transfer_30: segar ? 13 : 33, one_transfer_30_incremental: segar ? 15 : 90, multi_transfer_30_incremental: 4, reachable_station_summaries: {} }]),
    scoreComponent("route_resilience", segar ? 9 : 47, { fallback_examples: [{ label: "Alternative route option" }, { label: "Second route option" }] }, "The sample route set includes alternatives if a usual route is disrupted."),
  ]);
}

// The usual drive to a major road and its backup, and the peak delays, as measured for these two real blocks.
const sampleRoads = [
  [
    { name: "BUKIT PANJANG ROAD", latitude: 1.3779659, longitude: 103.7708078, minutes: 4.8, line: "{cnGigkxRm@BUZEf@D\\N^^b@p@h@nAl@NKVMPGZCV@ZJj@VxBlAHOp@mAf@m@\\U`Ae@VIr@KbBMnCSB?f@A|BRp@JNBJ@v@J`@HbATn@Nb@HPBPB`@FjBFB@jCMl@CX?v@?n@Hv@JB?v@VfAf@r@b@TLXN`Af@rAr@y@xA{@a@w@vA" },
    { name: "BUKIT PANJANG ROAD", latitude: 1.3797155, longitude: 103.7614837, minutes: 7, line: "{cnGigkxRm@BUZEf@D\\N^^b@p@h@nAl@NKVMPGZCV@ZJj@VxBlAIPoA~Be@|@Wf@Q\\iBfDi@hAOXkArCINIRs@bBK`@Kt@?j@@XBRVfA^r@d@f@hCjBPNNJ~DtCdAnAj@bALRLT`@r@h@l@NL~AdAz@\\\\J`ANbABf@?\\El@EfAUr@W`GaCx@WXILRd@|@fBtFn@^l@Th@@fCaArBq@|@QvAUdBMdBBoA^eCV}@JcAPgEhB" },
  ],
  [
    { name: "YIO CHU KANG LINK", latitude: 1.3568322, longitude: 103.8738483, minutes: 2.6, line: "eigGqw~xRJeB}@Gg@bFgAS]Gq@MqBm@oAk@MGMGuBy@a@KuAMObBI?eAGIA" },
    { name: "UPPER SERANGOON ROAD", latitude: 1.350103, longitude: 103.8738231, minutes: 3.5, line: "eigGqw~xRJeBhCRbAFK`FZB|@?X?d@MNI\\OJIlDiCx@o@l@g@h@f@vB`BfBnA|@h@]z@w@e@gByAcBqAOM" },
  ],
];
const samplePeaks: Array<Array<[string, number, number]>> = [
  [["Selected entry: Bukit Panjang Road", 5.8, 1.3], ["CBD (Raffles Place)", 35.7, 6.9]],
  [["Selected entry: Yio Chu Kang Link", 5, 1], ["CBD (Raffles Place)", 22.3, 2.2]],
];

function illustrativeDriving(index: number) {
  const segar = index === 0;
  return buildRollup([
    scoreComponent("major_road_access", segar ? 7 : 48, {}, "The usual drive to a major road.", (sampleRoads[index] ?? sampleRoads[0]).map((road, order) => ({ selected: order === 0, sla_major_road_name: road.name, catalogue_target_latitude: road.latitude, catalogue_target_longitude: road.longitude, baseline_driving_duration_minutes: road.minutes, encoded_polyline: road.line }))),
    scoreComponent("route_connectivity", segar ? 18 : 59, { distinct_expressways_reached: segar ? 3 : 4, independent_alternatives: segar ? 2 : 3, partially_independent_alternatives: 1 }, "Several alternative road corridors are available in this sample assessment."),
    scoreComponent("peak_access_penalty", segar ? 17 : 68, { penalty_minutes: segar ? 4.1 : 1.6 }, "The extra time these drives take at the morning peak.", (samplePeaks[index] ?? samplePeaks[0]).map(([destination, off, delay]) => ({ destination, off_peak_minutes: off, peak_minutes: off + delay, delay_minutes: delay }))),
  ]);
}

// Real MOE schools and straight-line distances, in kilometres.
const sampleSchools: Array<Array<[string, string, number]>> = [
  [["Beacon Primary School", "PRIMARY", 0.5], ["Greenridge Primary School", "PRIMARY", 0.67], ["West Spring Primary School", "PRIMARY", 0.79], ["Zhenghua Secondary School", "SECONDARY", 0.86], ["Zhenghua Primary School", "PRIMARY", 1.08], ["West Spring Secondary School", "SECONDARY", 1.46], ["West View Primary School", "PRIMARY", 1.54], ["Bukit Panjang Primary School", "PRIMARY", 1.7], ["Greenridge Secondary School", "SECONDARY", 1.76]],
  [["Zhonghua Secondary School", "SECONDARY", 0.72], ["Yangzheng Primary School", "PRIMARY", 0.76], ["Peicai Secondary School", "SECONDARY", 0.77], ["St. Gabriel's Secondary School", "SECONDARY", 0.83], ["Nanyang Junior College", "JUNIOR COLLEGE", 0.85], ["Zhonghua Primary School", "PRIMARY", 0.85], ["CHIJ Our Lady of Good Counsel", "PRIMARY", 1.13], ["St. Gabriel's Primary School", "PRIMARY", 1.28], ["Paya Lebar Methodist Girls' School (Secondary)", "SECONDARY", 1.33], ["Paya Lebar Methodist Girls' School (Primary)", "PRIMARY", 1.36], ["Maris Stella High School", "MIXED LEVEL", 1.43], ["Serangoon Garden Secondary School", "SECONDARY", 1.82], ["Bartley Secondary School", "SECONDARY", 1.83], ["Yuying Secondary School", "SECONDARY", 1.91], ["Bowen Secondary School", "SECONDARY", 1.94], ["Xinghua Primary School", "PRIMARY", 1.96], ["Anderson Serangoon Junior College", "JUNIOR COLLEGE", 1.99]],
];
const sampleSchoolsFurther: Array<Record<string, number>> = [{ "Yangzheng Primary School": 11.49 }, {}];

function illustrativeSchools(index: number, namedSchools: string[] = []) {
  const schools = sampleSchools[index] ?? sampleSchools[0];
  const distanceTo = (name: string) => schools.find(([school]) => school === name)?.[2] ?? sampleSchoolsFurther[index]?.[name] ?? null;
  const known = namedSchools.filter((name) => distanceTo(name) !== null);
  return {
    score: index === 1 ? 100 : 85, score_status: "calculated" as const, status: "available",
    schools_within_1km: schools.filter(([, , distance]) => distance <= 1).length, schools_within_2km: schools.length,
    nearest_school_distance_km: schools[0][2],
    nearby_schools: schools.map(([school_name, level, distance_km]) => ({ school_name, level, distance_km, address: "" })),
    named_school_distances_km: Object.fromEntries(namedSchools.map((name) => [name, distanceTo(name)])),
    matched_named_schools: Object.fromEntries(namedSchools.map((name) => [name, known.includes(name) ? name : null])),
    explanation: "Real school counts and straight-line distances for the two sample flats.",
    warnings: [],
  };
}

// Block comparisons for the walkthrough: [value, better-than %] per measure. The values are what the maps on the
// comparison page work out for these two blocks, so both agree; the percentages are approximate.
const illustrativeBenchmarks: Array<Record<string, [number, number]>> = [
  { pt_access_cost_minutes: [4, 42], pt_direct_bus_areas_within_60_min: [3, 3], pt_bus_areas_within_60_min: [9, 19], pt_mrt_stations_within_30_min: [28, 0], pt_backup_entry_cost_minutes: [9, 9], drive_major_road_baseline_minutes: [4.8, 7], drive_peak_delay_minutes: [4.1, 17], drive_next_road_extra_minutes: [2.2, 18] },
  { pt_access_cost_minutes: [1, 99], pt_direct_bus_areas_within_60_min: [20, 91], pt_bus_areas_within_60_min: [25, 95], pt_mrt_stations_within_30_min: [141, 97], pt_backup_entry_cost_minutes: [6, 47], drive_major_road_baseline_minutes: [2.6, 48], drive_peak_delay_minutes: [1.6, 68], drive_next_road_extra_minutes: [0.9, 59] },
];
const benchmarkUnits: Record<string, [string, "lower" | "higher"]> = {
  pt_access_cost_minutes: ["minutes", "lower"], pt_direct_bus_areas_within_60_min: ["towns", "higher"], pt_bus_areas_within_60_min: ["towns", "higher"], pt_mrt_stations_within_30_min: ["stations", "higher"], pt_backup_entry_cost_minutes: ["minutes", "lower"],
  drive_major_road_baseline_minutes: ["minutes", "lower"], drive_peak_delay_minutes: ["minutes", "lower"], drive_next_road_extra_minutes: ["minutes", "lower"],
};

const benchmarkLabels: Record<string, string> = {
  pt_access_cost_minutes: "Time to board a useful bus or train",
  pt_direct_bus_areas_within_60_min: "Towns within 60 min by direct bus",
  pt_bus_areas_within_60_min: "Towns within 60 min by bus, changing once at most",
  pt_mrt_stations_within_30_min: "MRT stations within 30 minutes",
  pt_backup_entry_cost_minutes: "Backup entry time (best independent route)",
  drive_major_road_baseline_minutes: "Baseline estimated drive to a major road",
  drive_peak_delay_minutes: "Typical weekday peak-hour delay",
  drive_next_road_extra_minutes: "Extra minutes to the next nearest major road",
};

function illustrativeLocationBenchmarks(index: number) {
  const rows = illustrativeBenchmarks[index] ?? illustrativeBenchmarks[0];
  const comparison = (pct: number) => ({ status: "available" as const, better_than_pct: pct, strictly_worse: pct * 100, tied: 0, group_size: 10000, town_name: null });
  return {
    status: "available" as const, block_key: `demo-${index}`, national_reference_blocks: 10000,
    measurements: Object.entries(rows).map(([measurementKey, [value, pct]]) => ({
      key: measurementKey, feature_set: measurementKey.startsWith("pt_") ? "public_transport" as const : "driving_baseline" as const, component: measurementKey,
      label: benchmarkLabels[measurementKey], unit: benchmarkUnits[measurementKey][0], direction: benchmarkUnits[measurementKey][1], comparison_phrase: "Better than",
      value, value_status: "measured" as const, national: comparison(pct), town: comparison(pct), complete_national_benchmark: true,
    })),
  };
}

const mockComparison = (state: DemoState) => {
  const ids = state.listings.map((listing) => listing.listing_id);
  const budget = Number(state.buyer_profile?.max_budget ?? 750000);
  const namedSchools = Array.isArray(state.buyer_profile?.named_schools) ? state.buyer_profile.named_schools.map(String) : [];
  const profilePriorities = Array.isArray(state.buyer_profile?.priorities) ? state.buyer_profile.priorities : [];
  const priorityNames = profilePriorities.map((priority) => typeof priority === "string" ? priority : String((priority as Record<string, unknown>).priority_type ?? ""));
  const priorities = priorityNames.length ? priorityNames.slice(0, 3) : ["FAIR_PRICE", "SPACE", "PUBLIC_TRANSPORT"];
  const valueScore = (listing: DemoState["listings"][number], index: number) => Math.round(fairPriceScore(listing.asking_price, demoFairPrice(listing, index).central_estimate, 1));
  const perListingFit = state.listings.map((listing, index) => {
    const factor = illustrativeFactors[index];
    const scores: Record<string, number> = {
      FAIR_PRICE: valueScore(listing, index),
      SPACE: Math.max(20, Math.min(100, Math.round((listing.floor_area_sqm / Math.max(...state.listings.map((item) => item.floor_area_sqm))) * 100))),
      PUBLIC_TRANSPORT: factor.publicTransport,
      DRIVING_ACCESS: factor.driving,
      SCHOOLS: factor.schools,
      LEASE: Math.min(100, Math.round((listing.remaining_lease_years / 75) * 100)),
    };
    const weights = priorities.map((_, priorityIndex) => [0.5, 0.3, 0.2][priorityIndex] ?? 0);
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    return Math.round(priorities.reduce((sum, priority, priorityIndex) => sum + (scores[priority] ?? 70) * (weights[priorityIndex] ?? 0), 0) / totalWeight);
  });
  const allPriorityScores = state.listings.map((listing, index) => {
    const factor = illustrativeFactors[index];
    const gain = standardNetGain({ ...valueInputs(listing, demoFairPrice(listing, index)), asking: listing.asking_price });
    return {
      FAIR_PRICE: valueScore(listing, index),
      SPACE: Math.max(20, Math.min(100, Math.round((listing.floor_area_sqm / Math.max(...state.listings.map((item) => item.floor_area_sqm))) * 100))),
      LEASE: Math.min(100, Math.round((listing.remaining_lease_years / 75) * 100)),
      PUBLIC_TRANSPORT: factor.publicTransport,
      DRIVING: factor.driving,
      SCHOOLS: factor.schools,
      FUTURE_VALUE: gain === null ? 0 : Math.round(futureValueScore(gain)),
    };
  });
  const recommendedIndex = perListingFit.length ? perListingFit.indexOf(Math.max(...perListingFit)) : -1;
  const immediate_metrics = state.listings.flatMap((listing, index) => [
    { listing_id: listing.listing_id, metric_name: "asking_price", raw_value: listing.asking_price, unit: "SGD", status: "AVAILABLE", explanation: "Asking price provided in the property listing.", provenance: "property listing" },
    { listing_id: listing.listing_id, metric_name: "price_per_sqm", raw_value: Math.round((listing.asking_price / listing.floor_area_sqm) * 100) / 100, unit: "SGD/sqm", status: "CALCULATED", explanation: "Asking price divided by listed floor area.", formula: "asking price / floor area", provenance: "calculated from property listing" },
    { listing_id: listing.listing_id, metric_name: "budget_difference", raw_value: budget - listing.asking_price, unit: "SGD", status: "CALCULATED", explanation: "Difference from the budget in your buyer profile.", formula: "budget - asking price", provenance: "calculated from buyer profile and property listing" },
    { listing_id: listing.listing_id, metric_name: "floor_area_sqm", raw_value: listing.floor_area_sqm, unit: "sqm", status: "AVAILABLE", explanation: "Floor area provided in the property listing.", provenance: "property listing" },
    { listing_id: listing.listing_id, metric_name: "remaining_lease_years", raw_value: listing.remaining_lease_years, unit: "years", status: "AVAILABLE", explanation: "Remaining lease provided in the property listing.", provenance: "property listing" },
    { listing_id: listing.listing_id, metric_name: "preference_fit_score", raw_value: perListingFit[index], unit: "out of 100", status: "ILLUSTRATIVE", explanation: "Weighted demonstration score based on the three selected priorities.", provenance: "illustrative walkthrough factors" },
  ]);
  return {
    session_id: "demo-session", listing_count: ids.length, can_compare: ids.length >= 2,
    immediate_metrics,
    preference_scores: ids.map((id, index) => ({ listing_id: id, overall_fit_score: perListingFit[index], total_score: perListingFit[index], rank: 1 + perListingFit.filter((score) => score > perListingFit[index]).length, coverage: 1, sub_scores: {}, all_priority_scores: allPriorityScores[index] })),
    recommendation: { recommended_listing_id: ids[recommendedIndex] ?? null, is_tie: perListingFit.filter((score) => score === perListingFit[recommendedIndex]).length > 1, is_provisional: false, one_sentence_summary: `${state.listings[recommendedIndex]?.display_name ?? "The leading listing"} scores highest against the three priorities selected for this illustrative walkthrough. The factor scores show where each flat has an advantage.`, confidence: "ILLUSTRATIVE", confidence_reasons: ["Connectivity, school and preference-fit scores are illustrative walkthrough data."], why_not_selected: {}, decision_hinge: "Compare the selected factors side by side; changing priority order changes the weighted fit score." },
    fair_price_status: "CALCULATED", fair_price_by_listing: Object.fromEntries(ids.map((id, index) => [id, demoFairPrice(state.listings[index], index)])),
    transport_by_listing: Object.fromEntries(ids.map((id, index) => [id, illustrativeTransport(index)])),
    driving_by_listing: Object.fromEntries(ids.map((id, index) => [id, illustrativeDriving(index)])),
    schools_by_listing: Object.fromEntries(ids.map((id, index) => [id, illustrativeSchools(index, namedSchools)])),
    location_benchmark_display: "on" as const,
    location_benchmarks_by_listing: Object.fromEntries(ids.map((id, index) => [id, illustrativeLocationBenchmarks(index)])),
    journey_results: ids.map((id, index) => ({ listing_id: id, important_location_id: "demo-location-0", mode: "PUBLIC_TRANSPORT", duration_minutes: index === 0 ? 54 : 25, difference_from_fastest_seconds: index === 0 ? 1740 : 0, is_fastest: index === 1, status: "AVAILABLE", provider: "ILLUSTRATIVE", route: SAMPLE_ROUTES[index] ?? null, requested_day_type: "WEEKDAY", requested_time_local: "08:00:00" })),
    regular_destination_journeys: ids.map((id, index) => ({ journey_estimate_id: `demo-drive-${index + 1}`, listing_id: id, important_location_id: "demo-location-0", destination_label: "Raffles Place", destination_address: "Raffles Place, Singapore", selected_day_type: "WEEKDAY", selected_time_local: "08:00:00", duration_minutes: index === 0 ? 38 : 22, difference_from_fastest_seconds: index === 0 ? 960 : 0, is_fastest: index === 1, status: "AVAILABLE", provider: "ILLUSTRATIVE", source: "ILLUSTRATIVE", confidence: "LOW" })),
    observations: [],
    enrichment_summary: ids.flatMap((listing_id) => ["PROPERTY_DATA", "LEASE", "TRANSACTION_DATA", "SCHOOLS", "PUBLIC_TRANSPORT", "DRIVING_ACCESS"].map((enrichment_type) => ({ listing_id, enrichment_type, status: "SUCCEEDED" }))), demo_mode: true,
  };
};

export function mockDemoApi<T>(path: string, init?: RequestInit): T | undefined {
  if (typeof window === "undefined") return undefined;
  // The query entry point can render child queries before DemoShell's effect runs.
  // Arm interception synchronously so a demo visit can never reach the real API.
  const inDemo = new URLSearchParams(window.location.search).get("demo") === "1"
    || document.body.dataset.demoActive === "true";
  if (!inDemo) return undefined;
  localStorage.setItem("nearhome_interactive_demo", "1");
  const method = (init?.method ?? "GET").toUpperCase();
  const state = getState();
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  let value: unknown;
  if (path.endsWith("/api/v1/sessions") && method === "POST") {
    value = { session_id: "demo-session", demo_mode: true, created_at: new Date().toISOString() };
  } else if (path.includes("/api/v1/sessions/demo-session/buyer-profile") && method === "PUT") {
    state.profile_saved = true;
    state.buyer_profile = body;
    saveState(state);
    value = { saved: true };
  } else if (path.includes("/api/v1/sessions/demo-session/smart-paste")) {
    const listing = listings[state.listings.length] ?? listings[1];
    const fields = { display_name: listing.display_name, address: listing.address, asking_price: listing.asking_price, floor_area_sqm: listing.floor_area_sqm, flat_type: listing.flat_type, flat_type_raw: listing.flat_type, flat_model: listing.flat_model, remaining_lease_years: listing.remaining_lease_years };
    state.pending_listing = fields;
    saveState(state);
    value = { listing_input_id: `demo-input-${state.listings.length + 1}`, suggested_values: fields, candidates: {}, evidence_by_field: {}, field_sources: {}, extraction_warnings: [], agent_claims: [], sourceType: "text" };
  } else if (path.includes("/api/v1/sessions/demo-session/listings/confirm") && method === "POST") {
    const fields = state.pending_listing ?? body;
    const listing = listings[state.listings.length] ?? listings[1];
    state.listings.push({ ...listing, ...fields, ...(Number(body.remaining_lease_years) > 0 ? { remaining_lease_years: Number(body.remaining_lease_years) } : {}), listing_id: `demo-flat-${state.listings.length + 1}` } as DemoListing);
    state.pending_listing = null;
    saveState(state);
    value = state.listings[state.listings.length - 1];
  } else if (path.includes("/api/v1/sessions/demo-session") && path.endsWith("/comparison")) {
    value = mockComparison(state);
  } else if (path.includes("/api/v1/sessions/demo-session/enrichment/start")) {
    state.job_started = true;
    state.job_started_at = Date.now();
    saveState(state);
    value = { job_id: "demo-job", status: "running", status_url: "/api/v1/jobs/demo-job?session_id=demo-session" };
  } else if (path.includes("/api/v1/jobs/demo-job")) {
    const elapsed = Date.now() - (state.job_started_at ?? Date.now());
    const completed = elapsed > 1_400;
    const progressStage = completed ? "completed" : elapsed < 250 ? "geocoding_and_property" : elapsed < 500 ? "checking_schools" : elapsed < 750 ? "calculating_fair_price" : elapsed < 1_000 ? "calculating_transport" : "calculating_driving";
    value = { job_id: "demo-job", session_id: "demo-session", status: completed ? "completed" : "running", progress_stage: progressStage, attempts: 1, error_code: null, error_message: null, result_available: completed, created_at: new Date().toISOString(), started_at: new Date().toISOString(), completed_at: completed ? new Date().toISOString() : null, updated_at: new Date().toISOString() };
  } else if (path.includes("/enrichment/status")) {
    const elapsed = Date.now() - (state.job_started_at ?? Date.now());
    const statusFor: Record<string, string> = {
      GEOCODING: elapsed > 180 ? "SUCCEEDED" : "RUNNING",
      PROPERTY_DATA: elapsed > 180 ? "SUCCEEDED" : "RUNNING",
      LEASE: elapsed > 180 ? "SUCCEEDED" : "RUNNING",
      TRANSACTION_DATA: elapsed > 1_400 ? "SUCCEEDED" : elapsed > 180 ? "RUNNING" : "QUEUED",
      SCHOOLS: elapsed > 500 ? "SUCCEEDED" : "RUNNING",
      FAIR_PRICE: elapsed > 750 ? "SUCCEEDED" : "QUEUED",
      PUBLIC_TRANSPORT: elapsed > 1_000 ? "SUCCEEDED" : "QUEUED",
      DRIVING_ACCESS: elapsed > 1_250 ? "SUCCEEDED" : "RUNNING",
    };
    value = { runs: state.listings.flatMap((listing) => Object.entries(statusFor).map(([enrichment_type, status]) => ({ listing_id: listing.listing_id, enrichment_type, status }))) };
  } else if (path.includes("/api/v1/sessions/demo-session")) {
    const profile = state.buyer_profile ?? {};
    const savedLocations = Array.isArray(profile.important_locations) ? profile.important_locations as Array<Record<string, unknown>> : [];
    const priorities = Array.isArray(profile.priorities) ? (profile.priorities as Array<Record<string, unknown>>).map((priority) => String(priority.priority_type ?? "")) : [];
    value = { session_id: "demo-session", profile_saved: state.profile_saved, buyer_profile: state.buyer_profile ? { max_budget: Number(profile.max_budget ?? 750000), main_transport_mode: String(profile.main_transport_mode ?? "MAINLY_PUBLIC_TRANSPORT"), schools_matter: Boolean(profile.schools_matter), named_schools: profile.named_schools ?? [], named_school: null, priorities, important_locations: savedLocations.map((location, index) => ({ important_location_id: `demo-location-${index}`, ...location, is_complete: true })) } : null, listings: state.listings, listing_count: state.listings.length, demo_mode: true };
  } else if (path.includes("/api/geocode")) {
    const q = new URLSearchParams(path.split("?")[1] ?? "").get("q") ?? "";
    value = { suggestions: [{ place_id: "demo-place", description: q.includes("school") ? "Serangoon, Singapore" : "Raffles Place, Singapore", main_text: q.includes("school") ? "Yangzheng Primary School" : "Raffles Place", formatted_address: "Raffles Place, Singapore", latitude: 1.284, longitude: 103.852 }] };
  } else if (method === "DELETE") {
    value = {};
  }
  return value as T | undefined;
}

export function resetDemoFixtures() {
  localStorage.removeItem(key);
}

export function startDemoEnrichmentFixture() {
  const state = getState();
  state.job_started = true;
  state.job_started_at = Date.now();
  saveState(state);
}

export function snapshotDemoFixtures() {
  return localStorage.getItem(key);
}

export function restoreDemoFixtures(snapshot: string | null) {
  if (snapshot === null) localStorage.removeItem(key);
  else localStorage.setItem(key, snapshot);
}

/**
 * The fixture state the walkthrough would have built by the time it reached a
 * step, so a jump can land there directly instead of replaying earlier steps.
 */
export function buildDemoFixtureState(options: { buyerProfile: Record<string, unknown> | null; listingCount: number; jobStartedAt?: number }): string | null {
  const { buyerProfile, listingCount, jobStartedAt } = options;
  if (!buyerProfile && listingCount === 0) return null;
  const state: DemoState = {
    ...emptyState(),
    profile_saved: buyerProfile !== null,
    buyer_profile: buyerProfile,
    // Mirrors what Smart Paste and the confirm call store for each flat.
    listings: listings.slice(0, listingCount).map((listing, index): DemoListing => ({ ...listing, listing_id: `demo-flat-${index + 1}` })),
    ...(jobStartedAt !== undefined ? { job_started: true, job_started_at: jobStartedAt } : {}),
  };
  return JSON.stringify(state);
}

export function getDemoGeocode(query: string) {
  const school = /school|primary|secondary|institution/i.test(query);
  const name = school ? "Yangzheng Primary School" : "Raffles Place";
  return { suggestions: [{ place_id: "demo-place", description: `${name}, Singapore`, main_text: name, formatted_address: `${name}, Singapore`, latitude: school ? 1.34865 : 1.284, longitude: school ? 103.8686 : 103.852 }] };
}

/** A completed two-flat comparison for the dev-only results preview page. */
export function buildResultsPreview(transportMode: "MAINLY_PUBLIC_TRANSPORT" | "MAINLY_DRIVING" | "BOTH" = "BOTH") {
  const namedSchools = ["Yangzheng Primary School"];
  const importantLocations = [{ important_location_id: "demo-location-0", label: "Work", formatted_address: "Raffles Place, Singapore", transport_mode: "BOTH", is_complete: true }];
  const state: DemoState = {
    ...emptyState(),
    profile_saved: true,
    buyer_profile: { max_budget: 750000, main_transport_mode: transportMode, schools_matter: true, named_schools: namedSchools, priorities: ["FAIR_PRICE", "SPACE", "PUBLIC_TRANSPORT"] },
    listings: listings.map(({ image: _image, ...listing }, index) => ({ ...listing, listing_id: `demo-flat-${index + 1}` })),
  };
  return {
    comparison: mockComparison(state),
    session: {
      listings: state.listings,
      buyer_profile: { main_transport_mode: transportMode, max_budget: 750000, priorities: ["FAIR_PRICE", "SPACE", "PUBLIC_TRANSPORT"], schools_matter: true, named_schools: namedSchools, named_school: null, important_locations: importantLocations },
    },
  };
}
