"use client";

import { type CSSProperties, type ReactNode } from "react";

import type {
  BenchmarkMeasurement,
  ComparisonResponse,
  FairPriceComparable,
  LocationBenchmarks,
  ModelRollupData,
} from "@/lib/api";
import { formatMeasurementValue, measurementFor } from "@/lib/location-benchmarks";
import { comparableDate } from "@/lib/fair-price";
import { drivingComponent } from "@/lib/driving";

export { topBottomLabel, tonesFor, fairPriceVerdict } from "@/lib/percentile-labels";
import { toneClass, topBottomLabel, tonesFor, type Tone } from "@/lib/percentile-labels";
export type { Tone };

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

export function nationalPct(measurement: BenchmarkMeasurement | null): number | null {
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
  { key: "pt_access_cost_minutes", label: "Walking and waiting time to your quickest bus or train" },
  { key: "pt_direct_bus_areas_within_60_min", label: "Towns within 60 min by direct bus" },
  { key: "pt_bus_areas_within_60_min", label: "Towns within 60 min by bus, changing once at most" },
  { key: "pt_mrt_stations_within_30_min", label: "Stations within 30 min by train" },
  { key: "pt_backup_entry_cost_minutes", label: "Walking and waiting time if your usual stop is down" },
];

export const DRIVING_MEASURES: Array<{ key: string; label: string }> = [
  { key: "drive_major_road_baseline_minutes", label: "Drive to the nearest major road" },
  { key: "drive_peak_delay_minutes", label: "Extra time at the morning peak" },
  { key: "drive_next_road_extra_minutes", label: "Extra time to the next nearest major road" },
];

export function measureText(measurement: BenchmarkMeasurement | null): string {
  if (!measurement) return "Not measured yet";
  const text = formatMeasurementValue(measurement);
  if (measurement.value_status === "measured" && ["drive_peak_delay_minutes", "drive_next_road_extra_minutes"].includes(measurement.key)) {
    return text.startsWith("about ") ? `+${text.slice(6)}` : `+${text}`;
  }
  return text;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function finite(value: unknown): number | null {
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
}: {
  flats: ListingRef[];
  benchmarks: Record<string, LocationBenchmarks>;
  measures: Array<{ key: string; label: string }>;
  rows: Array<{ key: string; label: string }>;
  sideFor?: (key: string, listingId: string) => ReactNode;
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
      </div>
    </>
  );
}

export function sideForDriving(driving: ComparisonResponse["driving_by_listing"]) {
  return function drivingSide(key: string, listingId: string) {
    if (key !== "drive_major_road_baseline_minutes") return null;
    const name = selectedExpressway(driving[listingId]);
    return name ? <ExpresswaySign name={name} /> : null;
  };
}

/* ---------------------------------------------------------------- Market estimate */

export function money(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? `$${Math.round(value).toLocaleString("en-SG")}` : "—";
}

/** With `labelled`, the bar carries its own numbers: asking at a yellow dot, the likely range at its ends and the estimate at the line. */
export function RangeBar({ low, high, estimate, asking, tone, labelled = false }: { low: number; high: number; estimate: number; asking: number | null; tone: Tone; labelled?: boolean }) {
  const min = Math.min(low, asking ?? low);
  const max = Math.max(high, asking ?? high);
  const pad = (max - min) * 0.12 || estimate * 0.05;
  const from = min - pad;
  const span = max + pad - from;
  const at = (value: number) => `${((value - from) / span) * 100}%`;
  // Shifted back by its own share of the width, so a label never runs past either end.
  const label = (kind: string, name: string, value: number) => <span className={`nh-rc-range-label nh-rc-range-${kind}`} style={{ left: at(value), transform: `translateX(-${at(value)})` }}><small>{name}</small> {money(value)}</span>;
  // The estimate goes a row lower when the shaded part is too short for three numbers.
  const tight = Math.min(estimate - low, high - estimate) / span < 0.3;
  return (
    <div className={`nh-rc-range${labelled ? " nh-rc-range-labelled" : ""}${tight ? " nh-rc-range-tight" : ""}`} aria-hidden={!labelled}>
      <span className="nh-rc-range-band" style={{ left: at(low), width: `calc(${at(high)} - ${at(low)})` }} />
      <span className="nh-rc-range-estimate" style={{ left: at(estimate) }} />
      {asking !== null && <span className={`nh-rc-range-asking ${labelled ? "" : toneClass(tone)}`} style={{ left: at(asking), "--from": at(estimate) } as CSSProperties} />}
      {labelled && <>{asking !== null && label("ask", "Asking", asking)}{label("low", "Low", low)}{label("mid", "Estimate", estimate)}{label("high", "High", high)}</>}
    </div>
  );
}

export function SalesTable({ rows }: { rows: FairPriceComparable[] }) {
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
