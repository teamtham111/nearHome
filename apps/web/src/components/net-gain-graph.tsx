import { useId } from "react";

import { MAX_YEARS, STANDARD_GROWTH, STANDARD_YEARS, projectValue } from "@/lib/future-value";
import { HDB_LOAN_RATE, HDB_MAX_LENGTH, MIN_STAY, USUAL_AGENT_FEE, purchaseResult, salePrice } from "@/lib/purchase";

export interface GraphFlat { name: string; asking: number; estimate: number; leaseYears: number }

const WIDTH = 388;
const HEIGHT = 190;
const LEFT = 52;
const RIGHT = 14;
const TOP = 20;
const BOTTOM = 26;
const STEP = 50_000;

/** The buyer's net gain if they sell after `years`, on the Investment potential card's starting choices. */
export function netGainAfter({ asking, estimate, leaseYears }: GraphFlat, years: number) {
  const sale = salePrice(estimate, projectValue(estimate, leaseYears, years, STANDARD_GROWTH));
  return purchaseResult(asking, sale.price, { years, ratePercent: HDB_LOAN_RATE, lengthYears: HDB_MAX_LENGTH, feePercent: USUAL_AGENT_FEE }).result;
}

const thousands = (value: number) => (value === 0 ? "$0" : `${value < 0 ? "−" : "+"}$${Math.abs(value) / 1000}k`);

/** Each flat's net gain by the year it is sold: above the line is a gain, below it a loss. */
export function NetGainGraph({ flats }: { flats: GraphFlat[] }) {
  const id = useId();
  const years = Array.from({ length: MAX_YEARS - MIN_STAY + 1 }, (_, index) => MIN_STAY + index);
  const lines = flats.map((flat) => ({ name: flat.name, gains: years.map((year) => netGainAfter(flat, year)) }));
  const all = lines.flatMap((line) => line.gains);
  const high = Math.ceil(Math.max(0, ...all) / STEP) * STEP;
  const low = Math.floor(Math.min(0, ...all) / STEP) * STEP;
  const x = (year: number) => LEFT + ((year - MIN_STAY) / (MAX_YEARS - MIN_STAY)) * (WIDTH - LEFT - RIGHT);
  const y = (gain: number) => TOP + ((high - gain) / (high - low || 1)) * (HEIGHT - TOP - BOTTOM);
  const ticks = Array.from({ length: (high - low) / STEP + 1 }, (_, index) => low + index * STEP);
  const stay = years.indexOf(STANDARD_YEARS);
  return (
    <svg className="nh-fg" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`Net gain by the year you sell. ${lines.map((line) => `${line.name}: ${thousands(line.gains[0])} after ${MIN_STAY} years, ${thousands(line.gains[line.gains.length - 1])} after ${MAX_YEARS} years.`).join(" ")}`}>
      {ticks.map((tick) => (
        <g key={tick}>
          <line className={tick === 0 ? "nh-fg-even" : "nh-fg-grid"} x1={LEFT} x2={WIDTH - RIGHT} y1={y(tick)} y2={y(tick)} />
          <text x={LEFT - 8} y={y(tick) + 4} textAnchor="end">{thousands(tick)}</text>
        </g>
      ))}
      <line className="nh-fg-stay" x1={x(STANDARD_YEARS)} x2={x(STANDARD_YEARS)} y1={TOP} y2={HEIGHT - BOTTOM} />
      {lines.map(({ name, gains }, index) => {
        const path = gains.map((gain, step) => `${step ? "L" : "M"}${x(years[step]).toFixed(1)} ${y(gain).toFixed(1)}`).join("");
        const gained = gains[stay] >= 0;
        return (
          <g key={name} className={gained ? "nh-fg-better" : "nh-fg-worse"}>
            <linearGradient id={`${id}-${index}`} x1="0" x2="0" y1={gained ? 0 : 1} y2={gained ? 1 : 0}>
              <stop offset="0" stopColor="currentColor" stopOpacity=".3" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".04" />
            </linearGradient>
            <path d={`${path}L${x(MAX_YEARS)} ${y(0)}L${x(MIN_STAY)} ${y(0)}Z`} fill={`url(#${id}-${index})`} />
            <path className="nh-fg-line" d={path} />
            <circle cx={x(STANDARD_YEARS)} cy={y(gains[stay])} r={5.5} fill="currentColor" stroke="var(--surface)" strokeWidth={2.5} />
            <text className="is-name" x={x(MIN_STAY) + 6} y={y(gains[0]) - 9}>{name}</text>
          </g>
        );
      })}
      {[MIN_STAY, STANDARD_YEARS, MAX_YEARS].map((year, index) => <text key={year} x={x(year)} y={HEIGHT - 8} textAnchor={(["start", "middle", "end"] as const)[index]}>{index ? `${year} years` : `Sell after ${year} years`}</text>)}
    </svg>
  );
}
