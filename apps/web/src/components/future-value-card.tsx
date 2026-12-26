"use client";

import { useState } from "react";
import { InfoTitle } from "@/components/info-title";
import { LeaseChange } from "@/components/lease-change";
import { ValueGraph, type GraphRange } from "@/components/value-graph";
import { FUTURE_VALUE_NAME, MAX_YEARS, MIN_LEASE, STANDARD_GROWTH, STANDARD_YEARS, growthAgainstLease, leaseTooShort, projectValue, purchaseGain, valuePath, type ValueFlat, type ValuePoint } from "@/lib/future-value";

const VALUE_INFO = (
  <div>
    <p>This is about the flat itself, whatever anyone asks for it. It starts from our market estimate, adds market growth, and takes away what the shorter lease costs.</p>
    <p>The asking price isn&apos;t used here, so an overpriced flat can still show a gain.</p>
    <p>Only this question counts in your ranking, always over 10 years in the middle market. Moving the sliders doesn&apos;t change it.</p>
  </div>
);
const PURCHASE_INFO = (
  <div>
    <p>This is about your own money. It compares the asking price with what the flat might sell for later.</p>
    <p>The later price is the same one as in the question above. Only the starting point changes, from our estimate to the asking price.</p>
    <p>If the asking price is above our estimate, you start behind, and the gap looks largest in the first few years.</p>
    <p>It leaves out loan interest, fees, renovation and inflation.</p>
  </div>
);

const SPEEDS = [["Slow", 1], ["Middle", STANDARD_GROWTH], ["Fast", 4.2]] as const;

const SPEED_REASONS = [
  ["Slow, 1.0% a year", "2010 to 2020.", "The weakest 10 years since 2000. We chose it because prices fell for six of those years, so it shows what a long slump does."],
  ["Middle, 2.4% a year", "1996 to 2026.", "Almost 30 years, starting from a peak. We chose it because it covers two long falls and two strong rises, so no single good or bad spell decides it."],
  ["Fast, 4.2% a year", "2016 to 2026.", "The last 10 years. We chose it because it’s the most recent stretch and includes the sharp rise from 2020 to 2025."],
] as const;

const SPEED_INFO = (
  <div>
    <p>How fast HDB resale prices rise each year. Slow, middle and fast are how fast they really grew on average, from HDB&apos;s Resale Price Index. Future prices may differ.</p>
    {SPEED_REASONS.map(([name, period, reason]) => <p key={name}><b>{name}</b><br />{period} {reason}</p>)}
  </div>
);

const plain = (value: number) => Math.round(value).toLocaleString("en-SG");
const money = (value: number) => `$${plain(Math.round(value / 1000) * 1000)}`;
const signed = (points: number) => `${points < 0 ? "−" : "+"}${Math.abs(points).toFixed(1)}%`;
const tone = (points: number) => (points > 0 ? "nh-rc-better" : points < 0 ? "nh-rc-worse" : "");

/** The highest figure, or null when the flats are too close to call. */
function clearBest(values: number[]) {
  const top = Math.max(...values);
  return values.length > 1 && top - Math.min(...values) >= 0.5 ? top : null;
}

function startNote(asking: number, estimate: number) {
  const gap = Math.round(asking / 1000) - Math.round(estimate / 1000);
  if (gap === 0) return "The asking price is about the same as our estimate.";
  return gap > 0
    ? `The asking price is ${money(gap * 1000)} above our estimate, so you start behind.`
    : `The asking price is ${money(-gap * 1000)} below our estimate, so you start ahead.`;
}

/** One range for every flat, as a share of its estimate, so the slopes can be compared. */
function sharedRange(flats: { flat: ValueFlat; path: ValuePoint[] }[]): GraphRange {
  const shares = flats.flatMap(({ flat, path }) => [
    ...path.flatMap((point) => [point.value / flat.estimate!, point.market / flat.estimate!]),
    ...(flat.asking ? [flat.asking / flat.estimate!] : []),
  ]);
  const low = Math.min(0.98, ...shares);
  const high = Math.max(1.06, ...shares);
  const space = (high - low) * 0.12;
  // More room below, where the lower line is named.
  return { low: low - space * 2, high: high + space * 1.4 };
}

/** A bar for one side of market growth against the shorter lease, on a scale both sides share. */
function Side({ points, scale }: { points: number; scale: number }) {
  return <dd className="nh-vc-side" aria-hidden="true"><i className={points < 0 ? "is-loss" : ""} style={{ width: `${(Math.abs(points) / scale) * 100}%` }} /></dd>;
}

function Gain({ points, best }: { points: number; best: boolean }) {
  return <div className="nh-vc-head"><strong className={`nh-vc-gain ${tone(points)}`}>{signed(points)}</strong>{best && <span className="nh-vc-tag">{points < 0 ? "Smaller loss" : "Better gain"}</span>}</div>;
}

export function FutureValueCard({ flats }: { flats: ValueFlat[] }) {
  const [years, setYears] = useState(STANDARD_YEARS);
  const [growth, setGrowth] = useState<number>(STANDARD_GROWTH);
  const rows = flats.map((flat) => {
    const tooShort = leaseTooShort(flat.leaseYears, years);
    const ok = flat.estimate !== null && flat.leaseYears !== null && !tooShort;
    const result = ok ? projectValue(flat.estimate!, flat.leaseYears!, years, growth) : null;
    const path = ok ? valuePath(flat.estimate!, flat.leaseYears!, growth) : [];
    return { flat, tooShort, result, path, purchase: result && flat.asking ? purchaseGain(flat.asking, result.value, years) : null };
  });
  const totals = rows.flatMap((row) => (row.result ? [row.result.total] : []));
  const best = clearBest(totals);
  const bestPurchase = clearBest(rows.flatMap((row) => (row.purchase ? [row.purchase.total] : [])));
  const scale = Math.max(1, ...rows.flatMap((row) => (row.result ? [Math.abs(row.result.market), Math.abs(row.result.lease)] : [])));
  const range = sharedRange(rows.filter((row) => row.result));
  const yearsLabel = `${years} ${years === 1 ? "year" : "years"}`;
  return (
    <section id="sec-value" data-demo-id="comparison-future-value" className="nh-card nh-rc-card" aria-labelledby="sec-value-heading">
      <h3 id="sec-value-heading" className="nh-rc-title">{FUTURE_VALUE_NAME}</h3>
      <p className="nh-rc-intro">Two separate questions. The first starts from our own market estimate, the second from the asking price.</p>
      <div className="nh-vc-controls">
        <div>
          <label htmlFor="vc-years">Years until you sell <output>{yearsLabel}</output></label>
          <input id="vc-years" type="range" min={1} max={MAX_YEARS} value={years} onChange={(event) => setYears(Number(event.target.value))} />
        </div>
        <div>
          <div className="nh-vc-asked"><InfoTitle title="Market growth each year" htmlFor="vc-growth" info={SPEED_INFO} /><output htmlFor="vc-growth">{signed(growth)}</output></div>
          <input id="vc-growth" type="range" min={-3} max={7} step={0.1} value={growth} onChange={(event) => setGrowth(Number(event.target.value))} />
          <div className="nh-vc-speeds">
            {SPEEDS.map(([label, value]) => <button key={label} type="button" aria-pressed={growth === value} onClick={() => setGrowth(value)}>{label} {value.toFixed(1)}%</button>)}
          </div>
        </div>
      </div>
      <ul className="nh-vg-keys" aria-label="What the lines mean">
        <li><i className="is-market" />Market value only</li>
        <li><i className="is-value" />Market value with lease decay</li>
        <li><i className="is-lease" />Lost to lease decay</li>
        {rows.some((row) => row.purchase) && <li><i className="is-asking" />Asking price</li>}
      </ul>
      <div className="nh-vc-flats">
        {rows.map(({ flat, result, path, purchase, tooShort }) => (
            <div key={flat.id} className="nh-vc-flat">
              <span className="nh-rc-flat">{flat.name}</span>
              {result ? (
                <>
                  <div className="nh-vc-part">
                    <InfoTitle title="How might the home’s value change?" info={VALUE_INFO} />
                    <div>
                      <Gain points={result.total} best={result.total === best} />
                      <p className="nh-rc-fp-facts">in {yearsLabel}, or {signed(result.yearly)} a year. From our estimate of {money(flat.estimate!)} today to about {money(result.value)}.</p>
                    </div>
                    <ValueGraph path={path} years={years} range={range} estimate={flat.estimate!} asking={flat.asking ?? null} />
                    <dl className="nh-vc-parts">
                      <dt>Market growth</dt><dd className={tone(result.market)}>{signed(result.market)}</dd>
                      <Side points={result.market} scale={scale} />
                      <dt><LeaseChange leaseYears={flat.leaseYears!} years={years} /></dt><dd className={tone(result.lease)}>{signed(result.lease)}</dd>
                      <Side points={result.lease} scale={scale} />
                      <dt className="is-total">Total</dt><dd className="is-total">{signed(result.total)}</dd>
                    </dl>
                    <p className="nh-vc-why">{growthAgainstLease(result)}</p>
                    <p className="nh-rc-fp-facts">{result.breakEven > 0 ? `Holds its value if the market grows ${result.breakEven.toFixed(1)}% a year.` : "Holds its value even if the market stays flat."}</p>
                  </div>
                  <div className="nh-vc-part is-purchase">
                    <InfoTitle title="How would my purchase do?" info={PURCHASE_INFO} />
                    {purchase ? (
                      <>
                        <div>
                          <Gain points={purchase.total} best={purchase.total === bestPurchase} />
                          <p className="nh-rc-fp-facts">in {yearsLabel}, or {signed(purchase.yearly)} a year, if you pay the asking price.</p>
                        </div>
                        <dl className="nh-vc-parts">
                          <dt>You pay</dt><dd>{money(flat.asking!)}</dd>
                          <dt>You sell for about</dt><dd>{money(result.value)}</dd>
                        </dl>
                        <p className="nh-rc-fp-facts">{startNote(flat.asking!, flat.estimate!)}</p>
                      </>
                    ) : <p className="nh-rc-fp-facts">This needs the asking price.</p>}
                  </div>
                </>
              ) : (
                <p className="nh-rc-fp-facts">{tooShort ? `The lease would drop below ${MIN_LEASE} years, and too few flats that old have sold to estimate a value. Try fewer years.` : "This needs a market estimate and the remaining lease."}</p>
              )}
            </div>
        ))}
      </div>
    </section>
  );
}
