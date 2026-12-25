"use client";

import { useState, type CSSProperties, type ReactNode } from "react";

import type {
  BenchmarkMeasurement,
  ComparisonResponse,
  FairPriceComparable,
  FairPriceData,
  LocationBenchmarks,
  ModelRollupData,
  SessionListing,
} from "@/lib/api";
import { formatMeasurementValue, measurementFor } from "@/lib/location-benchmarks";
import { comparableDate, displayedComparables, formatValuationDifference, resolveAskingPrice } from "@/lib/fair-price";
import { drivingComponent, parkingPrimary } from "@/lib/driving";

export { topBottomLabel, tonesFor, fairPriceVerdict } from "@/lib/percentile-labels";
import { topBottomLabel, tonesFor, fairPriceVerdict, type Tone } from "@/lib/percentile-labels";
export type { Tone };

function toneClass(tone: Tone) {
  return tone === "better" ? "nh-rc-better" : tone === "worse" ? "nh-rc-worse" : "";
}

function BlockIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 12 18" className={filled ? "nh-rc-block is-on" : "nh-rc-block"} aria-hidden="true">
      <rect x="1" y="1" width="10" height="16" rx="1" />
      <path d="M3.5 4h1.5M7 4h1.5M3.5 7.5h1.5M7 7.5h1.5M3.5 11h1.5M7 11h1.5" />
    </svg>
  );
}

/** Ten HDB blocks; the more filled, the better the block does against every HDB block in Singapore. */
export function BlockIcons({ betterThanPct, tone, size = "md" }: { betterThanPct: number | null | undefined; tone: Tone; size?: "md" | "lg" }) {
  if (betterThanPct == null || !Number.isFinite(betterThanPct)) return null;
  const filled = Math.max(1, Math.min(10, Math.round(betterThanPct / 10)));
  return (
    <span className={`nh-rc-blocks nh-rc-blocks-${size} ${toneClass(tone)}`} role="img" aria-label={`${filled} of 10 blocks filled`}>
      {Array.from({ length: 10 }, (_, index) => <BlockIcon key={index} filled={index < filled} />)}
    </span>
  );
}

function nationalPct(measurement: BenchmarkMeasurement | null): number | null {
  if (!measurement || measurement.value_status === "unavailable") return null;
  if (measurement.national?.status !== "available") return null;
  const pct = measurement.national.better_than_pct;
  return typeof pct === "number" && Number.isFinite(pct) ? pct : null;
}

/** The average Singapore percentile across the given measurements, or null when none is available. */
export function groupPct(benchmarks: LocationBenchmarks | undefined, keys: string[]): number | null {
  const pcts = keys.map((key) => nationalPct(measurementFor(benchmarks, key))).filter((pct): pct is number => pct !== null);
  if (!pcts.length) return null;
  return pcts.reduce((total, pct) => total + pct, 0) / pcts.length;
}

export const TRANSPORT_MEASURES: Array<{ key: string; label: string }> = [
  { key: "pt_access_cost_minutes", label: "Time to your first train or bus" },
  { key: "pt_direct_bus_corridors", label: "Areas you can reach by direct bus" },
  { key: "pt_one_transfer_bus_corridors", label: "Areas reachable with one bus change" },
  { key: "pt_mrt_stations_within_30_min", label: "Stations within 30 min by train" },
  { key: "pt_backup_entry_cost_minutes", label: "Backup route if your usual stop is down" },
];

export const DRIVING_MEASURES: Array<{ key: string; label: string }> = [
  { key: "drive_major_road_baseline_minutes", label: "Drive to the nearest major road" },
  { key: "drive_peak_delay_minutes", label: "Extra time at peak" },
  { key: "drive_route_flexibility_extra_minutes", label: "Backup route if your usual road is blocked" },
];

function measureText(measurement: BenchmarkMeasurement | null): string {
  if (!measurement) return "Not measured yet";
  const text = formatMeasurementValue(measurement);
  if (measurement.value_status === "measured" && ["drive_peak_delay_minutes", "drive_route_flexibility_extra_minutes"].includes(measurement.key)) {
    return text.startsWith("about ") ? `+${text.slice(6)}` : `+${text}`;
  }
  return text;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** The expressway (e.g. "PIE") reached by the selected major-road entry, when known. */
export function selectedExpressway(rollup: ModelRollupData | undefined): string | null {
  const component = drivingComponent(rollup, "major_road_access");
  const evidence = Array.isArray(component?.evidence) ? component.evidence.map(record) : [];
  const selected = evidence.find((item) => item.selected === true) ?? evidence[0];
  const value = record(component?.value);
  const name = selected?.expressway ?? value.expressway;
  return typeof name === "string" && name.trim() ? name.trim().toUpperCase() : null;
}

export function ExpresswaySign({ name }: { name: string }) {
  return <span className="nh-rc-sign" aria-label={`Reaches the ${name}`}>{name}</span>;
}

type ListingRef = { id: string; name: string };

/** The average rank per flat over all `measures`, then block icons for each of `rows`. */
export function RankedMeasures({
  flats,
  benchmarks,
  measures,
  rows,
  sideFor,
  extraRows,
}: {
  flats: ListingRef[];
  benchmarks: Record<string, LocationBenchmarks>;
  measures: Array<{ key: string; label: string }>;
  rows: Array<{ key: string; label: string }>;
  sideFor?: (key: string, listingId: string) => ReactNode;
  extraRows?: ReactNode;
}) {
  const headline = flats.map((flat) => groupPct(benchmarks[flat.id], measures.map((measure) => measure.key)));
  const headlineTones = tonesFor(headline, true);
  return (
    <>
      <div className="nh-rc-headlines" style={{ gridTemplateColumns: `repeat(${flats.length}, minmax(0, 1fr))` }}>
        {flats.map((flat, index) => (
          <div key={flat.id} className={`nh-rc-headline ${toneClass(headlineTones[index])}`}>
            <span className="nh-rc-flat">{flat.name}</span>
            <strong>{topBottomLabel(headline[index]) ?? "Not ranked yet"}</strong>
            <BlockIcons betterThanPct={headline[index]} tone={headlineTones[index]} size="lg" />
            <small>of HDB blocks in Singapore</small>
          </div>
        ))}
      </div>
      <div className="nh-rc-rows">
        {rows.map((measure) => {
          const measurements = flats.map((flat) => measurementFor(benchmarks[flat.id], measure.key));
          const pcts = measurements.map(nationalPct);
          const tones = tonesFor(pcts, true);
          return (
            <div key={measure.key} className="nh-rc-row">
              <p className="nh-rc-row-label">{measure.label}</p>
              <div className="nh-rc-row-values" style={{ gridTemplateColumns: `repeat(${flats.length}, minmax(0, 1fr))` }}>
                {flats.map((flat, index) => (
                  <div key={flat.id} className={`nh-rc-cell ${toneClass(tones[index])}`}>
                    <span className="nh-rc-cell-value">{measureText(measurements[index])}{sideFor?.(measure.key, flat.id)}</span>
                    <BlockIcons betterThanPct={pcts[index]} tone={tones[index]} />
                    <small>{topBottomLabel(pcts[index]) ?? "Not ranked"}</small>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {extraRows}
      </div>
    </>
  );
}

/** A big "Top X%" per flat, then one row of block icons per measure. */
export function BenchmarkCard({
  id,
  demoId,
  title,
  intro,
  flats,
  benchmarks,
  measures,
  sideFor,
  extraRows,
  details,
  fallback,
}: {
  id: string;
  demoId?: string;
  title: string;
  intro: string;
  flats: ListingRef[];
  benchmarks: Record<string, LocationBenchmarks>;
  measures: Array<{ key: string; label: string }>;
  /** Something to show beside a flat's value on one measure (e.g. an expressway sign). */
  sideFor?: (key: string, listingId: string) => ReactNode;
  extraRows?: ReactNode;
  details: ReactNode;
  /** Shown instead of the ranked rows when no flat has a published block comparison. */
  fallback: ReactNode;
}) {
  const keys = measures.map((measure) => measure.key);
  const ranked = flats.some((flat) => groupPct(benchmarks[flat.id], keys) !== null);
  return (
    <section id={id} data-demo-id={demoId} className="nh-card nh-rc-card" aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`} className="nh-rc-title">{title}</h3>
      <p className="nh-rc-intro">{intro}</p>
      {ranked ? (
        <RankedMeasures flats={flats} benchmarks={benchmarks} measures={measures} rows={measures} sideFor={sideFor} extraRows={extraRows} />
      ) : (
        <div className="nh-rc-fallback">{fallback}</div>
      )}
      {ranked && (
        <details className="nh-rc-more">
          <summary>How each flat was measured</summary>
          <div className="mt-3">{details}</div>
        </details>
      )}
    </section>
  );
}

/** Parking is not ranked: plain numbers only. */
export function ParkingRow({ flats, driving }: { flats: ListingRef[]; driving: ComparisonResponse["driving_by_listing"] }) {
  const facts = flats.map((flat) => {
    const component = drivingComponent(driving[flat.id], "parking_convenience");
    const primary = parkingPrimary(component);
    return {
      walk: finite(primary?.walk_minutes),
      within500: finite(record(component?.value).reasonable_carparks_within_500m),
    };
  });
  if (facts.every((fact) => fact.walk === null && fact.within500 === null)) return null;
  return (
    <div className="nh-rc-row">
      <p className="nh-rc-row-label">Parking</p>
      <div className="nh-rc-row-values" style={{ gridTemplateColumns: `repeat(${flats.length}, minmax(0, 1fr))` }}>
        {flats.map((flat, index) => (
          <div key={flat.id} className="nh-rc-cell nh-rc-parking">
            <span className="nh-rc-cell-value">{facts[index].walk === null ? "Walk not known" : `${Math.round(facts[index].walk as number)} min walk to the nearest car park`}</span>
            <small>{facts[index].within500 === null ? "" : `${facts[index].within500} car park${facts[index].within500 === 1 ? "" : "s"} within 500 m`}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

export function sideForDriving(driving: ComparisonResponse["driving_by_listing"]) {
  return function drivingSide(key: string, listingId: string) {
    if (key !== "drive_major_road_baseline_minutes") return null;
    const name = selectedExpressway(driving[listingId]);
    return name ? <ExpresswaySign name={name} /> : null;
  };
}

/* ---------------------------------------------------------------- Fair price */

export function money(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? `$${Math.round(value).toLocaleString("en-SG")}` : "—";
}

export function RangeBar({ low, high, estimate, asking, tone }: { low: number; high: number; estimate: number; asking: number | null; tone: Tone }) {
  const min = Math.min(low, asking ?? low);
  const max = Math.max(high, asking ?? high);
  const pad = (max - min) * 0.12 || estimate * 0.05;
  const from = min - pad;
  const span = max + pad - from;
  const at = (value: number) => `${((value - from) / span) * 100}%`;
  return (
    <div className="nh-rc-range" aria-hidden="true">
      <span className="nh-rc-range-band" style={{ left: at(low), width: `calc(${at(high)} - ${at(low)})` }} />
      <span className="nh-rc-range-estimate" style={{ left: at(estimate) }} />
      {asking !== null && <span className={`nh-rc-range-asking ${toneClass(tone)}`} style={{ left: at(asking), "--from": at(estimate) } as CSSProperties} />}
    </div>
  );
}

function SalesTable({ rows }: { rows: FairPriceComparable[] }) {
  return (
    <div className="nh-rc-sales-wrap">
      <table className="nh-rc-sales">
        <thead><tr><th scope="col">Month</th><th scope="col">Block</th><th scope="col">Storey</th><th scope="col">Floor area</th><th scope="col">Price</th></tr></thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={String(row.transaction_id ?? index)}>
              <td>{comparableDate(row)}</td>
              <td>{row.address ?? `${row.block ?? ""} ${row.street ?? ""}`.trim()}</td>
              <td>{row.storey_range ?? "—"}</td>
              <td>{row.floor_area_sqm != null ? `${row.floor_area_sqm} sqm` : "—"}</td>
              <td>{money(row.resale_price)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FairPriceCard({
  flats,
  listings,
  fairPrice,
  status,
  details,
}: {
  flats: ListingRef[];
  listings: SessionListing[];
  fairPrice: Record<string, FairPriceData>;
  status: string;
  details: ReactNode;
}) {
  const [shown, setShown] = useState(0);
  const listingById = Object.fromEntries(listings.map((listing) => [listing.listing_id, listing]));
  const rows = flats.map((flat) => {
    const fp = fairPrice[flat.id];
    const estimate = fp && fp.status !== "INSUFFICIENT_EVIDENCE" ? finite(fp.central_estimate) : null;
    const asking = fp ? resolveAskingPrice(listingById[flat.id], fp) : finite(listingById[flat.id]?.asking_price);
    const pct = estimate !== null ? formatValuationDifference(asking, estimate).percentage : null;
    return { flat, fp, estimate, asking, pct };
  });
  const tones = tonesFor(rows.map((row) => row.pct), false);
  const blockSales = rows.map((row) => row.fp?.block_recent_sales ?? []);
  const hasBlockSales = blockSales.some((sales) => sales.length > 0);
  const salesFor = (index: number) => (hasBlockSales ? blockSales[index] : rows[index].fp ? displayedComparables(rows[index].fp as FairPriceData).slice(0, 10) : []);
  const pending = status === "AWAITING_ENRICHMENT" || status === "NOT_STARTED";
  return (
    <section id="sec-fair-price" data-demo-id="comparison-fair-price" className="nh-card nh-rc-card" aria-labelledby="sec-fair-price-heading">
      <h3 id="sec-fair-price-heading" className="nh-rc-title">Fair price</h3>
      <p className="nh-rc-intro">Our estimate of what each flat would sell for, from a model trained on HDB resale records. The shaded bar is the likely range, the line is the estimate and the dot is the asking price.</p>
      {pending ? (
        <p className="text-sm text-slate-600">The estimate appears once each flat&apos;s sales records have been checked.</p>
      ) : (
        <div className="nh-rc-fp-list">
          {rows.map((row, index) => (
            <div key={row.flat.id} className="nh-rc-fp">
              <div className="nh-rc-fp-head">
                <span className="nh-rc-flat">{row.flat.name}</span>
                <strong className={toneClass(tones[index])}>{row.pct === null ? "No reliable estimate yet" : fairPriceVerdict(row.pct)}</strong>
              </div>
              {row.estimate !== null && row.fp && finite(row.fp.range_low) !== null && finite(row.fp.range_high) !== null ? (
                <RangeBar low={row.fp.range_low as number} high={row.fp.range_high as number} estimate={row.estimate} asking={row.asking} tone={tones[index]} />
              ) : null}
              <p className="nh-rc-fp-facts">
                Asking {money(row.asking)}
                {row.estimate !== null && <> · Estimate {money(row.estimate)}{row.pct !== null && <> ({row.pct > 0 ? "+" : ""}{row.pct.toFixed(1)}%)</>}</>}
                {row.fp && finite(row.fp.range_low) !== null && finite(row.fp.range_high) !== null && <> · Likely range {money(row.fp.range_low)} to {money(row.fp.range_high)}</>}
              </p>
            </div>
          ))}
        </div>
      )}
      {!pending && rows.some((_, index) => salesFor(index).length > 0) && (
        <details className="nh-rc-more" data-demo-id="comparison-fair-price-comparables">
          <summary>{hasBlockSales ? "Recent sales behind each estimate" : "Recent similar sales behind each estimate"}</summary>
          <p className="mt-2 text-sm text-slate-600">
            {hasBlockSales
              ? "The last 10 resale transactions in each flat's own block, newest first. They are evidence for the estimate, not the estimate itself."
              : "Recent similar resale transactions near each flat. They are evidence for the estimate, not the estimate itself."}
          </p>
          {flats.length > 1 && (
            <div className="nh-rc-tabs" role="tablist" aria-label="Choose a flat">
              {flats.map((flat, index) => (
                <button key={flat.id} type="button" role="tab" aria-selected={shown === index} className={shown === index ? "is-on" : ""} onClick={() => setShown(index)}>{flat.name}</button>
              ))}
            </div>
          )}
          {salesFor(shown).length ? <SalesTable rows={salesFor(shown)} /> : <p className="mt-2 text-sm text-slate-600">No recent sales recorded for this block.</p>}
        </details>
      )}
      <details className="nh-rc-more">
        <summary>How the estimate was made</summary>
        <div className="mt-3">{details}</div>
      </details>
    </section>
  );
}

/* ---------------------------------------------------------------- Schools */

type SchoolAssessment = ComparisonResponse["schools_by_listing"][string];

function hashAngle(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

export function SchoolRings({ name, assessment, chosen }: { name: string; assessment: SchoolAssessment | undefined; chosen: string[] }) {
  const schools = assessment?.nearby_schools ?? [];
  const hasBearing = schools.some((school) => typeof school.bearing_deg === "number");
  const chosenOfficial = new Set(Object.values(assessment?.matched_named_schools ?? {}).filter((value): value is string => Boolean(value)));
  const scale = 44; // px per km
  const point = (distance: number, bearing: number) => {
    const radians = (bearing * Math.PI) / 180;
    const r = Math.min(2.15, distance) * scale;
    return { x: 100 + Math.sin(radians) * r, y: 100 - Math.cos(radians) * r };
  };
  const chosenOutside = chosen
    .map((school) => ({ school, distance: assessment?.named_school_distances_km?.[school] }))
    .filter((item): item is { school: string; distance: number } => typeof item.distance === "number" && !schools.some((nearby) => chosenOfficial.has(nearby.school_name) && assessment?.matched_named_schools?.[item.school] === nearby.school_name));
  return (
    <figure className="nh-rc-rings">
      <figcaption className="nh-rc-flat">{name}</figcaption>
      <svg viewBox="0 0 200 200" role="img" aria-label={`${assessment?.schools_within_1km ?? 0} schools within 1 km and ${assessment?.schools_within_2km ?? 0} within 2 km of ${name}`}>
        <circle className="nh-rc-ring nh-rc-ring-2" cx="100" cy="100" r={2 * scale} />
        <circle className="nh-rc-ring nh-rc-ring-1" cx="100" cy="100" r={scale} />
        <text x="100" y={100 - scale - 4} textAnchor="middle" className="nh-rc-ring-label">1 km</text>
        <text x="100" y={100 - 2 * scale - 4} textAnchor="middle" className="nh-rc-ring-label">2 km</text>
        {schools.map((school, index) => {
          const bearing = typeof school.bearing_deg === "number" ? school.bearing_deg : (index * 137.5 + hashAngle(school.school_name)) % 360;
          const { x, y } = point(school.distance_km, bearing);
          const isChosen = chosenOfficial.has(school.school_name);
          return <circle key={`${school.school_name}-${index}`} className={isChosen ? "nh-rc-dot is-chosen" : "nh-rc-dot"} cx={x} cy={y} r={isChosen ? 5 : 3.5} style={{ animationDelay: `${0.5 + index * 0.05}s` }}><title>{school.school_name}</title></circle>;
        })}
        {chosenOutside.map((item) => {
          const { x, y } = point(item.distance, hashAngle(item.school));
          return <circle key={item.school} className="nh-rc-dot is-chosen" cx={x} cy={y} r={5}><title>{item.school}</title></circle>;
        })}
        <rect className="nh-rc-home" x="95" y="93" width="10" height="14" rx="1" />
      </svg>
      <p className="nh-rc-ring-counts"><b>{assessment?.schools_within_1km ?? 0}</b> within 1 km · <b>{assessment?.schools_within_2km ?? 0}</b> within 2 km</p>
      {!hasBearing && schools.length > 0 && <p className="nh-rc-ring-note">Dots show distance; their direction is not yet known.</p>}
    </figure>
  );
}
