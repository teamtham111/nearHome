"use client";

import { useState } from "react";
import { FUTURE_VALUE_NAME, MIN_LEASE, STANDARD_GROWTH, STANDARD_YEARS, leaseTooShort, projectValue, type ValueFlat } from "@/lib/future-value";

const SPEEDS = [["Slow", 1], ["Middle", STANDARD_GROWTH], ["Fast", 4.2]] as const;

const plain = (value: number) => Math.round(value).toLocaleString("en-SG");
const money = (value: number) => `$${plain(Math.round(value / 1000) * 1000)}`;
const signed = (points: number) => `${points < 0 ? "−" : "+"}${Math.abs(points).toFixed(1)}%`;
const tone = (points: number) => (points > 0 ? "nh-rc-better" : points < 0 ? "nh-rc-worse" : "");

export function FutureValueCard({ flats }: { flats: ValueFlat[] }) {
  const [years, setYears] = useState(STANDARD_YEARS);
  const [growth, setGrowth] = useState<number>(STANDARD_GROWTH);
  const rows = flats.map((flat) => {
    const tooShort = leaseTooShort(flat.leaseYears, years);
    const ok = flat.estimate !== null && flat.leaseYears !== null && !tooShort;
    return { flat, tooShort, result: ok ? projectValue(flat.estimate!, flat.leaseYears!, years, growth) : null };
  });
  const totals = rows.flatMap((row) => (row.result ? [row.result.total] : []));
  const best = totals.length > 1 && Math.max(...totals) - Math.min(...totals) >= 0.5 ? Math.max(...totals) : null;
  const scale = Math.max(30, ...totals.map((total) => Math.abs(total) * 1.05));
  const yearsLabel = `${years} ${years === 1 ? "year" : "years"}`;
  return (
    <section id="sec-value" data-demo-id="comparison-future-value" className="nh-card nh-rc-card" aria-labelledby="sec-value-heading">
      <h3 id="sec-value-heading" className="nh-rc-title">{FUTURE_VALUE_NAME}</h3>
      <p className="nh-rc-intro">How much each flat could gain or lose, from the market and the shorter lease.</p>
      <p className="nh-vc-basis">The percentage comes only from the market and the lease. <b>The dollar amounts start from our own fair price estimate, not the asking price.</b> If you pay more than our estimate, your own gain would be smaller.</p>
      <div className="nh-vc-controls">
        <div>
          <label htmlFor="vc-years">Years until you sell <output>{yearsLabel}</output></label>
          <input id="vc-years" type="range" min={1} max={15} value={years} onChange={(event) => setYears(Number(event.target.value))} />
        </div>
        <div>
          <label htmlFor="vc-growth">Market growth each year <output>{signed(growth)}</output></label>
          <input id="vc-growth" type="range" min={-3} max={7} step={0.1} value={growth} onChange={(event) => setGrowth(Number(event.target.value))} />
          <div className="nh-vc-speeds">
            {SPEEDS.map(([label, value]) => <button key={label} type="button" aria-pressed={growth === value} onClick={() => setGrowth(value)}>{label} {value.toFixed(1)}%</button>)}
          </div>
        </div>
      </div>
      <div className="nh-vc-flats">
        {rows.map(({ flat, result, tooShort }) => {
          const isBest = result !== null && result.total === best;
          const width = result ? (Math.abs(result.total) / scale) * 50 : 0;
          return (
            <div key={flat.id} className={`nh-vc-flat${isBest ? " is-best" : ""}`}>
              <div className="nh-vc-head"><span className="nh-rc-flat">{flat.name}</span>{isBest && <span className="nh-vc-tag">{result.total < 0 ? "Smaller loss" : "Better gain"}</span>}</div>
              {result && <p className="nh-vc-start">Our estimate today <b>{money(flat.estimate!)}</b><small>Not the asking price</small></p>}
              {result ? (
                <>
                  <div>
                    <strong className={`nh-vc-gain ${tone(result.total)}`}>{signed(result.total)}</strong>
                    <p className="nh-rc-fp-facts">in {yearsLabel}, or {signed(result.yearly)} a year. Our estimate would {result.total < 0 ? "fall" : "grow"} to about {money(result.value)}.</p>
                  </div>
                  <div>
                    <div className="nh-vc-bar" aria-hidden="true"><i className={result.total < 0 ? "is-loss" : ""} style={{ left: `${result.total < 0 ? 50 - width : 50}%`, width: `${width}%` }} /><b /></div>
                    <p className="nh-vc-barnote">Line marks our estimate today</p>
                  </div>
                </>
              ) : (
                <p className="nh-rc-fp-facts">{tooShort ? `The lease would drop below ${MIN_LEASE} years, and too few flats that old have sold to estimate a value. Try fewer years.` : "This needs a fair price estimate and the remaining lease."}</p>
              )}
              {result && (
                <>
                  <dl className="nh-vc-parts">
                    <dt>Market</dt><dd className={tone(result.market)}>{signed(result.market)}</dd>
                    <dt>Shorter lease, {Math.round(flat.leaseYears!)} to {Math.round(flat.leaseYears!) - years} years</dt><dd className={tone(result.lease)}>{signed(result.lease)}</dd>
                    <dt className="is-total">Total</dt><dd className="is-total">{signed(result.total)}</dd>
                  </dl>
                  <p className="nh-rc-fp-facts">{result.breakEven > 0 ? `Holds its value if the market grows ${result.breakEven.toFixed(1)}% a year.` : "Holds its value even if the market stays flat."}</p>
                </>
              )}
            </div>
          );
        })}
      </div>
      <p className="nh-rc-fp-facts">A projection, not a promise. It leaves out loan interest, fees, renovation and inflation. Slow is the weakest 10 years since 2000, middle is the average since the 1996 peak, and fast is the last 10 years. The {FUTURE_VALUE_NAME} priority always uses 10 years and the middle market, so moving these controls doesn&apos;t change your best match.</p>
    </section>
  );
}
