"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { DrivingScene, TransportScene } from "@/components/feature-scenes";
import { DRIVING_MEASURES, RangeBar, RankedMeasures, TRANSPORT_MEASURES, fairPriceVerdict, money, selectedExpressway, sideForDriving, tonesFor } from "@/components/result-cards";
import { buildResultsPreview } from "@/demo/fixtures";
import { comparableDate, formatValuationDifference } from "@/lib/fair-price";
import { FUTURE_VALUE_NAME, STANDARD_GROWTH, STANDARD_YEARS, projectValue, toPercent, valueInputs } from "@/lib/future-value";
import { measurementFor } from "@/lib/location-benchmarks";

// The four homepage cards. Every figure comes from the same sample flats, and the same
// components, as the full sample comparison, so the two can't drift apart.

type Phase = "still" | "waiting" | "playing";

/** Plays its content once when it scrolls into view, and again on Replay. */
function FeatureCard({ title, intro, note, children }: { title: string; intro: string; note?: string; children: (playing: boolean) => ReactNode }) {
  const card = useRef<HTMLElement | null>(null);
  const id = useId();
  const [phase, setPhase] = useState<Phase>("still");
  const [run, setRun] = useState(0);

  useEffect(() => {
    const element = card.current;
    if (!element || !("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setPhase("waiting");
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      setPhase("playing");
    }, { rootMargin: "0px 0px -25% 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <article ref={card} className="nh-feature" data-phase={phase} aria-labelledby={id}>
      <div className="nh-feature-head">
        <h3 id={id}>{title}</h3>
        {phase === "playing" && <button type="button" aria-label={`Replay the ${title} animation`} onClick={() => setRun((value) => value + 1)}>Replay</button>}
      </div>
      <p className="nh-feature-intro">{intro}</p>
      <div className="nh-feature-body" key={`${phase}-${run}`}>{children(phase === "playing")}</div>
      {note && <p className="nh-feature-note">{note}</p>}
    </article>
  );
}

const SPEEDS = [["Slow", 1], ["Middle", STANDARD_GROWTH], ["Fast", 4.2]] as const;
const signed = (points: number) => `${points > 0 ? "+" : points < 0 ? "−" : ""}${Math.abs(points).toFixed(1)}%`;
const tone = (points: number) => (points > 0 ? "nh-rc-better" : points < 0 ? "nh-rc-worse" : "");

function ValueSample({ name, estimate, asking, leaseYears, playing }: { name: string; estimate: number; asking: number; leaseYears: number; playing: boolean }) {
  const [years, setYears] = useState(playing ? 1 : STANDARD_YEARS);
  const [growth, setGrowth] = useState<number>(STANDARD_GROWTH);
  const timer = useRef<number | undefined>(undefined);

  // Count the years up to 10, unless the visitor takes over the slider.
  useEffect(() => {
    if (!playing) return;
    let year = 1;
    timer.current = window.setInterval(() => {
      year += 1;
      setYears(year);
      if (year >= STANDARD_YEARS) window.clearInterval(timer.current);
    }, 220);
    return () => window.clearInterval(timer.current);
  }, [playing]);

  const result = projectValue(estimate, asking, leaseYears, years, growth);
  const width = (Math.abs(result.total) / Math.max(30, Math.abs(result.total) * 1.05)) * 50;
  const gap = toPercent(asking / estimate - 1);
  const yearsLabel = `${years} ${years === 1 ? "year" : "years"}`;
  return (
    <>
      <div className="nh-vc-controls">
        <div>
          <label htmlFor="feature-years">Years until you sell <output>{yearsLabel}</output></label>
          <input id="feature-years" type="range" min={1} max={15} value={years} onChange={(event) => { window.clearInterval(timer.current); setYears(Number(event.target.value)); }} />
        </div>
        <div role="group" aria-label="Market growth each year">
          <p className="nh-feature-label">Market growth each year</p>
          <div className="nh-vc-speeds">
            {SPEEDS.map(([label, value]) => <button key={label} type="button" aria-pressed={growth === value} onClick={() => setGrowth(value)}>{label} {value.toFixed(1)}%</button>)}
          </div>
        </div>
      </div>
      <div className="nh-vc-flat">
        <span className="nh-rc-flat">{name}</span>
        <div className="nh-feature-gain">
          <strong className={`nh-vc-gain ${tone(result.total)}`}>{signed(result.total)}</strong>
          <p className="nh-rc-fp-facts">on the {money(asking)} you pay. Worth about {money(Math.round(result.value / 1000) * 1000)} in {yearsLabel}.</p>
        </div>
        <div>
          <div className="nh-vc-bar" aria-hidden="true"><i className={result.total < 0 ? "is-loss" : ""} style={{ left: `${result.total < 0 ? 50 - width : 50}%`, width: `${width}%` }} /><b /></div>
          <p className="nh-vc-barnote">Line marks the price you pay</p>
        </div>
        <dl className="nh-vc-parts">
          <dt>Price you pay, {gap === 0 ? "same as" : `${Math.abs(gap).toFixed(1)}% ${gap > 0 ? "above" : "below"}`} our estimate</dt><dd className={tone(result.start)}>{signed(result.start)}</dd>
          <dt>Market</dt><dd className={tone(result.market)}>{signed(result.market)}</dd>
          <dt>Shorter lease, {Math.round(leaseYears)} to {Math.round(leaseYears) - years} years</dt><dd className={tone(result.lease)}>{signed(result.lease)}</dd>
          <dt className="is-total">Total</dt><dd className="is-total">{signed(result.total)}</dd>
        </dl>
      </div>
    </>
  );
}

const pick = (measures: typeof TRANSPORT_MEASURES, keys: string[]) => measures.filter((measure) => keys.includes(measure.key));
const TRANSPORT_ROWS = pick(TRANSPORT_MEASURES, ["pt_access_cost_minutes", "pt_direct_bus_corridors", "pt_mrt_stations_within_30_min"]);

export function FeatureCards() {
  const { comparison, session } = useMemo(() => buildResultsPreview("BOTH"), []);
  const flats = session.listings.map((listing) => ({ id: listing.listing_id, name: listing.display_name.split(" · ")[0] }));
  const benchmarks = comparison.location_benchmarks_by_listing;
  const first = benchmarks[flats[0].id];
  const prices = session.listings.map((listing, index) => {
    const fair = comparison.fair_price_by_listing[listing.listing_id];
    return { ...flats[index], fair, asking: listing.asking_price, pct: formatValuationDifference(listing.asking_price, fair.central_estimate).percentage };
  });
  const priceTones = tonesFor(prices.map((price) => price.pct), false);
  const inputs = valueInputs(session.listings[0], comparison.fair_price_by_listing[flats[0].id]);

  return (
    <section className="nh-v2-shell nh-v2-section" id="features" aria-labelledby="features-heading">
      <div className="nh-home-compare-head">
        <div>
          <h2 className="nh-v2-h2" id="features-heading">What the listing doesn’t tell you</h2>
          <p className="nh-v2-sub">NearHome works these out for every flat you paste. Here’s how two flats compare.</p>
        </div>
        <Link className="nh-v2-button nh-v2-button-secondary" href="/sample-comparison">See a full sample comparison <span aria-hidden="true">→</span></Link>
      </div>
      <div className="nh-features">
        <FeatureCard
          title="Public transport"
          intro="How soon you’re on a train or bus, and how far it takes you. Buses that run along the same road count as one corridor, so you see how many areas you can reach, not how many bus numbers."
          note="Also ranked: areas with one bus change, and your backup if the usual stop is down."
        >
          {() => (
            <>
              <TransportScene areas={measurementFor(first, "pt_direct_bus_corridors")?.value ?? 0} stations={measurementFor(first, "pt_mrt_stations_within_30_min")?.value ?? 0} />
              <RankedMeasures flats={flats} benchmarks={benchmarks} measures={TRANSPORT_MEASURES} rows={TRANSPORT_ROWS} />
            </>
          )}
        </FeatureCard>
        <FeatureCard
          title="Driving"
          intro="How quickly you can get out of the estate and onto a major road, on a normal day, at the morning peak, and when your usual road is blocked."
          note="Timed along real routes. Being close to a road doesn’t count if there’s no way on."
        >
          {() => (
            <>
              <DrivingScene road={selectedExpressway(comparison.driving_by_listing[flats[0].id]) ?? "PIE"} />
              <RankedMeasures flats={flats} benchmarks={benchmarks} measures={DRIVING_MEASURES} rows={DRIVING_MEASURES} sideFor={sideForDriving(comparison.driving_by_listing)} />
            </>
          )}
        </FeatureCard>
        <FeatureCard
          title="Fair price"
          intro="What the flat would likely sell for today, from our own model trained on HDB resale records. The bar is the likely range, the line is our estimate and the dot is the asking price."
        >
          {() => (
            <>
              <div className="nh-rc-fp-list">
                {prices.map((price, index) => (
                  <div key={price.id} className="nh-rc-fp">
                    <div className="nh-rc-fp-head">
                      <span className="nh-rc-flat">{price.name}</span>
                      <strong className={priceTones[index] === "better" ? "nh-rc-better" : priceTones[index] === "worse" ? "nh-rc-worse" : ""}>{price.pct === null ? null : fairPriceVerdict(price.pct)}</strong>
                    </div>
                    <RangeBar low={price.fair.range_low} high={price.fair.range_high} estimate={price.fair.central_estimate} asking={price.asking} tone={priceTones[index]} />
                    <p className="nh-rc-fp-facts">
                      Asking {money(price.asking)} · Estimate {money(price.fair.central_estimate)}{price.pct !== null && <> ({price.pct > 0 ? "+" : ""}{price.pct.toFixed(1)}%)</>}<br />
                      Likely range {money(price.fair.range_low)} to {money(price.fair.range_high)}
                    </p>
                  </div>
                ))}
              </div>
              <div className="nh-feature-sales">
                <p className="nh-feature-label">Recent similar sales near {flats[0].name}</p>
                <table className="nh-rc-sales">
                  <thead className="sr-only"><tr><th scope="col">Month</th><th scope="col">Block</th><th scope="col">Floor area</th><th scope="col">Price</th></tr></thead>
                  <tbody>
                    {prices[0].fair.comparables.slice(0, 3).map((sale) => (
                      <tr key={sale.transaction_id}><td>{comparableDate(sale)}</td><td>{sale.address}</td><td>{sale.floor_area_sqm} sqm</td><td>{money(sale.resale_price)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </FeatureCard>
        <FeatureCard title={FUTURE_VALUE_NAME} intro="What you could gain or lose on the price you pay, with the shorter lease counted in. Try it: move the slider." note="A projection, not a promise.">
          {(playing) => <ValueSample name={flats[0].name} estimate={inputs.estimate!} asking={inputs.asking!} leaseYears={inputs.leaseYears!} playing={playing} />}
        </FeatureCard>
      </div>
      <p className="nh-v2-footnote">Sample flats: Blk 214 Bishan St 23 and Blk 206 Serangoon Ctrl. Transport and driving figures are illustrative.</p>
    </section>
  );
}
