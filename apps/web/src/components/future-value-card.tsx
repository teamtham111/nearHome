"use client";

import { useState, type ReactNode } from "react";
import { InfoTitle } from "@/components/info-title";
import { LeaseChange } from "@/components/lease-change";
import { FUTURE_VALUE_NAME, MAX_YEARS, MIN_LEASE, STANDARD_GROWTH, STANDARD_YEARS, leaseTooShort, projectValue, type ValueFlat } from "@/lib/future-value";
import { BANK_LOAN_RATE, HDB_LOAN_RATE, HDB_MAX_LENGTH, MAX_LENGTH, MAX_PRICE, MIN_PRICE, MIN_STAY, USUAL_AGENT_FEE, breakEven, purchaseResult, salePrice } from "@/lib/purchase";

const RESULT_INFO = (
  <div>
    <p>What you would make or lose if you pay the asking price above, live in the flat and then sell it. We take what you put in away from what you get back.</p>
    <p>The sale price starts from our own market estimate, not the asking price. So if you pay more than our estimate, you start behind.</p>
    <p>Permanent residents, and anyone who already owns a home, may pay extra stamp duty that isn&apos;t counted here. It also leaves out renovation, legal fees, an agent when you buy, town council fees, property tax, repairs and the rent you save by living there.</p>
  </div>
);

const STAY_INFO = <p>HDB owners must live in a resale flat for at least 5 years before selling it, so this starts at 5. A few flats need 10 years.</p>;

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

const RATE_INFO = (
  <div>
    <p>We use the same rate for the whole loan.</p>
    <p><b>HDB loan, 2.6% a year</b><br />It has been 2.6% for many years, but it can change.</p>
    <p><b>Bank loan, about 2% a year</b><br />Most banks offered 1.7% to 2.3% in December 2026. These rates change after the first few years.</p>
  </div>
);

const LENGTH_INFO = (
  <div>
    <p>How many years you take to pay off the loan. It starts at 25 years for both HDB and bank loans.</p>
    <p><b>HDB loan</b><br />25 years at most. It is shorter if you would be past 65 by the end.</p>
    <p><b>Bank loan</b><br />30 years at most for an HDB flat. Past 25 years, banks lend only 55% of the price instead of 75%, so you need a bigger down payment.</p>
    <p>A longer loan means smaller payments but more interest.</p>
  </div>
);

const FEE_INFO = (
  <div>
    <p>The share of the sale price you pay your agent when you sell. About 2% is usual, before GST.</p>
    <p>Choose 0% if you plan to sell it yourself.</p>
  </div>
);

const money = (value: number) => `$${Math.round(value).toLocaleString("en-SG")}`;
/** Dollars with a plus or minus in front, and none for zero. */
const change = (value: number) => (value === 0 ? "$0" : `${value < 0 ? "−" : "+"}${money(Math.abs(value))}`);
const signed = (points: number) => `${points < 0 ? "−" : "+"}${Math.abs(points).toFixed(1)}%`;
const tone = (value: number) => (value > 0 ? "nh-rc-better" : value < 0 ? "nh-rc-worse" : "");
const inYears = (count: number) => `${count} ${count === 1 ? "year" : "years"}`;

type DialProps = { id: string; title: string; info: ReactNode; min: number; max: number; step?: number; value: number; shown: string; onChange: (value: number) => void; choices: ReadonlyArray<readonly [string, number]> };

/** A slider with its value beside the name and the usual values as buttons under it. */
function Dial({ id, title, info, min, max, step = 1, value, shown, onChange, choices }: DialProps) {
  return (
    <div>
      <div className="nh-vc-asked"><InfoTitle title={title} htmlFor={id} info={info} /><output htmlFor={id}>{shown}</output></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <div className="nh-vc-speeds">
        {choices.map(([label, choice]) => <button key={label} type="button" aria-pressed={value === choice} onClick={() => onChange(choice)}>{label}</button>)}
      </div>
    </div>
  );
}

/** The price paid. It follows what is typed once that is a real price, and goes back to the last one if not. */
function PriceField({ id, listed, value, onChange }: { id: string; listed: number | null; value: number | null; onChange: (value: number | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const change = (text: string) => {
    setDraft(text);
    const price = Number(text.replace(/[^\d.]/g, ""));
    if (price >= MIN_PRICE && price <= MAX_PRICE) onChange(price);
  };
  return (
    <div className="nh-vc-price">
      <label htmlFor={id}>Asking price</label>
      <span><i aria-hidden="true">$</i><input id={id} type="text" inputMode="numeric" autoComplete="off" value={draft ?? value?.toLocaleString("en-SG") ?? ""} onChange={(event) => change(event.target.value)} onBlur={() => setDraft(null)} /></span>
      <small>
        {value === listed ? (listed ? "Type another price to try it" : "The listing has no price, so type one") : listed ? <>Listed at {money(listed)} <button type="button" onClick={() => { setDraft(null); onChange(null); }}>Undo</button></> : "Your own price"}
      </small>
    </div>
  );
}

type Part = { key: string; name: string; note: string; value: number };

/** One side of the sum: its total, a bar made of `bar`, and a line for each part. */
function Side({ title, total, bar, rest, parts, keyed = false, brief = false }: { title: string; total: number; bar: Array<{ key: string; share: number }>; rest?: { key: string; share: number }; parts: Part[]; keyed?: boolean; brief?: boolean }) {
  return (
    <div className="nh-vc-flow">
      <h4>{title} <b className={tone(total)}>{change(total)}</b></h4>
      <div className="nh-vc-stack" aria-hidden="true">
        {[...bar, ...(rest ? [rest] : [])].filter(({ share }) => share > 0).map(({ key, share }) => <i key={key} className={`is-${key}`} style={{ width: `${Math.min(share, 1) * 100}%` }} />)}
      </div>
      <ul className={keyed ? "is-keyed" : undefined}>
        {parts.map(({ key, name, note, value }) => (
          <li key={key}>{keyed && <i className={`is-${key}`} aria-hidden="true" />}<span>{name}{!brief && <small>{note}</small>}</span><b className={tone(value)}>{change(value)}</b></li>
        ))}
      </ul>
    </div>
  );
}

/** With `short`, the homepage's version: that intro, two choices, and only the result and the two bars for each flat. */
export function FutureValueCard({ flats, short }: { flats: ValueFlat[]; short?: string }) {
  const [years, setYears] = useState(STANDARD_YEARS);
  const [growth, setGrowth] = useState<number>(STANDARD_GROWTH);
  const [rate, setRate] = useState(HDB_LOAN_RATE);
  const [length, setLength] = useState(HDB_MAX_LENGTH);
  const [fee, setFee] = useState(USUAL_AGENT_FEE);
  /** Prices typed in for a flat, instead of its listed one. */
  const [typed, setTyped] = useState<Record<string, number | null>>({});
  const changeRate = (value: number) => {
    setRate(value);
    if (value === HDB_LOAN_RATE) setLength((now) => Math.min(now, HDB_MAX_LENGTH));
  };
  const terms = { years, ratePercent: rate, lengthYears: length, feePercent: fee };
  const rows = flats.map((flat) => {
    const price = typed[flat.id] ?? flat.asking ?? null;
    if (flat.estimate === null || flat.leaseYears === null) return { flat, missing: "This needs our market estimate and the remaining lease." };
    if (leaseTooShort(flat.leaseYears, years)) return { flat, missing: `The lease would drop below ${MIN_LEASE} years, and too few flats that old have sold to estimate a value. Try fewer years.` };
    if (!price) return { flat, price, missing: "This needs the asking price." };
    const projected = projectValue(flat.estimate, flat.leaseYears, years, growth);
    const sale = salePrice(flat.estimate, projected);
    return { flat, price, leaseYears: flat.leaseYears, projected, sale, sum: purchaseResult(price, sale.price, terms), even: breakEven(sale.price, terms) };
  });
  const [first, second] = rows.flatMap((row) => (row.sum ? [row.sum.result] : [])).sort((a, b) => b - a);
  // No winner when the flats are too close to call.
  const top = second !== undefined && first - second >= 1000 ? first : null;
  return (
    <section id="sec-value" data-demo-id="comparison-future-value" className={`nh-card nh-rc-card${short ? " is-short" : ""}`} aria-labelledby="sec-value-heading">
      <h3 id="sec-value-heading" className="nh-rc-title">{FUTURE_VALUE_NAME}</h3>
      <p className="nh-rc-intro">{short ?? "What you might make or lose if you buy the flat, live in it, then sell it. Change the asking price to try an offer. It only changes this section."}</p>
      <div className={short ? "nh-vc-controls" : "nh-vc-controls is-five"}>
        <Dial id="vc-years" title="How long will you stay?" info={STAY_INFO} min={MIN_STAY} max={MAX_YEARS} value={years} shown={inYears(years)} onChange={setYears} choices={[["5 years", 5], ["10 years", 10], ["15 years", 15]]} />
        <Dial id="vc-growth" title="Market growth each year" info={SPEED_INFO} min={-3} max={7} step={0.1} value={growth} shown={signed(growth)} onChange={setGrowth} choices={[["Slow 1.0%", 1], ["Middle 2.4%", STANDARD_GROWTH], ["Fast 4.2%", 4.2]]} />
        {!short && (
          <>
            <Dial id="vc-rate" title="Loan interest each year" info={RATE_INFO} min={1} max={5} step={0.1} value={rate} shown={`${rate.toFixed(1)}%`} onChange={changeRate} choices={[["HDB loan 2.6%", HDB_LOAN_RATE], ["Bank loan 2.0%", BANK_LOAN_RATE]]} />
            <Dial id="vc-length" title="Loan length" info={LENGTH_INFO} min={5} max={MAX_LENGTH} value={length} shown={inYears(length)} onChange={setLength} choices={[["15 years", 15], ["20 years", 20], ["25 years", 25], ["30 years", 30]]} />
            <Dial id="vc-fee" title="Agent fee when you sell" info={FEE_INFO} min={0} max={3} step={0.5} value={fee} shown={`${fee.toFixed(1)}%`} onChange={setFee} choices={[["No agent 0%", 0], ["Usual 2%", USUAL_AGENT_FEE]]} />
          </>
        )}
      </div>
      <div className="nh-vc-flats is-sums">
        {rows.map(({ flat, price = null, missing, leaseYears, projected, sale, sum, even }) => {
          const head = (
            <div className="nh-vc-top">
              <span className="nh-rc-flat">{flat.name}</span>
              {short ? <p className="nh-rc-fp-facts">Asking {price === null ? "price not given" : money(price)}</p> : flat.estimate !== null && flat.leaseYears !== null && <PriceField id={`vc-price-${flat.id}`} listed={flat.asking ?? null} value={price ?? flat.asking ?? null} onChange={(value) => setTyped((now) => ({ ...now, [flat.id]: value }))} />}
            </div>
          );
          if (!sum || price === null) return <div key={flat.id} className="nh-vc-flat">{head}<p className="nh-rc-fp-facts">{missing}</p></div>;
          const most = Math.max(sum.putIn, sum.getBack);
          const gap = Math.abs(sum.result) / most;
          return (
            <div key={flat.id} className="nh-vc-flat">
              {head}
              <div>
                <InfoTitle title={sum.result < 0 ? "You could lose about" : "You could make about"} info={RESULT_INFO} />
                <div className="nh-vc-head">
                  <strong className={`nh-vc-gain ${tone(sum.result)}`}>{change(sum.result)}</strong>
                  {sum.result === top && <span className="nh-vc-tag">{top < 0 ? "Smallest loss" : "Best result"}</span>}
                </div>
              </div>
              <Side
                title="You put in" total={-sum.putIn} keyed brief={Boolean(short)}
                bar={[{ key: "down", share: sum.downPayment / most }, { key: "repaid", share: sum.repaid / most }, { key: "interest", share: sum.interest / most }, { key: "duty", share: sum.duty / most }]}
                rest={sum.result > 0 ? { key: "more", share: gap } : undefined}
                parts={[
                  { key: "down", name: "Down payment", note: `${sum.downPercent}% of the price, in cash or CPF`, value: -sum.downPayment },
                  { key: "repaid", name: "Loan repaid", note: `Your payments of ${money(sum.monthly)} a month for ${inYears(sum.paidYears)} cover this and the interest`, value: -sum.repaid },
                  { key: "interest", name: "Loan interest", note: `${rate.toFixed(1)}% a year. You don’t get this back`, value: -sum.interest },
                  { key: "duty", name: "Buyer’s stamp duty", note: "Tax every buyer pays, on resale flats too", value: -sum.duty },
                ]}
              />
              <Side
                title="You get back" total={sum.getBack} brief={Boolean(short)}
                bar={[{ key: "back", share: sum.getBack / most }]}
                rest={sum.result < 0 ? { key: "gone", share: gap } : undefined}
                parts={[
                  { key: "sale", name: "Sale price", note: `Our estimate after ${inYears(years)}, worked out below`, value: sum.sale },
                  { key: "fee", name: "Agent fee", note: `${fee.toFixed(1)}% of the sale price`, value: -sum.fee },
                  { key: "owed", name: sum.owed ? `Loan for the remaining ${inYears(length - years)}` : "Loan still owed", note: sum.owed ? "You pay this off when you sell" : "Paid off by then", value: -sum.owed },
                ]}
              />
              {!short && (
                <>
                  <div className="nh-vc-sum">
                    <p><b className="nh-rc-worse">{change(-sum.putIn)}</b> {sum.getBack < 0 ? "−" : "+"} <b className={tone(sum.getBack)}>{money(Math.abs(sum.getBack))}</b></p>
                    <p className="is-total"><span>{sum.result < 0 ? "You lose" : "You make"}</span><b className={tone(sum.result)}>= {change(sum.result)}</b></p>
                  </div>
                  <details className="nh-vc-made">
                    <summary>How we got the sale price</summary>
                    <dl className="nh-vc-parts">
                      <dt>Our estimate today</dt><dd>{money(sale.today)}</dd>
                      <dt>Market growth</dt><dd className={tone(projected.market)}>{signed(projected.market)}</dd>
                      <dt><LeaseChange leaseYears={leaseYears} years={years} /></dt><dd className={tone(projected.lease)}>{signed(projected.lease)}</dd>
                    </dl>
                    <p className="nh-rc-fp-facts">Both percentages are of our estimate today.</p>
                    <div className="nh-vc-sums">
                      <p>100% {projected.market < 0 ? "−" : "+"} {Math.abs(projected.market).toFixed(1)}% {projected.lease < 0 ? "−" : "+"} {Math.abs(projected.lease).toFixed(1)}% = {sale.percent.toFixed(1)}%</p>
                      <p>{money(sale.today)} × {sale.percent.toFixed(1)}%</p>
                      <p className="is-total"><span>Estimated sale price</span><b>{money(sale.price)}</b></p>
                    </div>
                  </details>
                  {even && (
                    <details className="nh-vc-made">
                      <summary>How we got the break-even price</summary>
                      <p className="nh-rc-fp-facts">The most you could pay and still get back everything you put in. We start from the sale price and take off what buying and owning the flat costs you.</p>
                      <dl className="nh-vc-parts">
                        <dt>Estimated sale price</dt><dd className={tone(sale.price)}>{change(sale.price)}</dd>
                        <dt>Agent fee</dt><dd className={tone(-even.fee)}>{change(-even.fee)}</dd>
                        <dt>Loan interest over {inYears(sum.paidYears)}</dt><dd className={tone(-even.interest)}>{change(-even.interest)}</dd>
                        <dt>Buyer’s stamp duty</dt><dd className={tone(-even.duty)}>{change(-even.duty)}</dd>
                      </dl>
                      <div className="nh-vc-sums">
                        <p className="is-total"><span>Break-even price</span><b>= {money(even.price)}</b></p>
                        <p>{even.price === price ? "The same as the asking price" : `${money(Math.abs(price - even.price))} ${even.price < price ? "less" : "more"} than the asking price`}</p>
                      </div>
                      <p className="nh-rc-fp-facts">The interest and stamp duty are for a flat bought at this price, so they differ from the ones above.</p>
                    </details>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
