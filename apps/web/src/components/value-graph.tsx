"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { MAX_YEARS, type ValuePoint } from "@/lib/future-value";

/** Shares of the estimate, so 1 is today's value. */
export type GraphRange = { low: number; high: number };

const HEIGHT = 230;
const LEFT = 54;
const RIGHT = 12;
const TOP = 18;
const BOTTOM = 26;
const TICKS = [0, 5, 10, 15];
const STEPS = [5, 10, 20, 25, 50, 100, 200, 500, 1000].map((step) => step * 1000);

const short = (value: number) => (value >= 999_500 ? `$${(value / 1e6).toFixed(2)}m` : `$${Math.round(value / 1000)}k`);
const inYears = (year: number) => (year === 0 ? "Today" : `In ${year} ${year === 1 ? "year" : "years"}`);

/** Names each line where it ends and puts the sale price above its dot, clear of the lines and of each other. */
function placeLabels({ path, years, width, asking, x, y }: { path: ValuePoint[]; years: number; width: number; asking: number | null; x: (year: number) => number; y: (value: number) => number }) {
  const last = path[path.length - 1];
  const narrow = width < 340;
  const leaseLines = narrow ? ["Market value with", "lease decay"] : ["Market value with lease decay"];
  const leaseWidth = narrow ? 110 : 186;
  const nameX = Math.max(x(last.year), LEFT + leaseWidth + 4);
  /** The heights a line passes through between two points across the graph. */
  const heights = (key: "value" | "market", from: number, to: number) => {
    const under = path.filter((point) => x(point.year) >= from - 12 && x(point.year) <= to + 12);
    return (under.length ? under : [last]).map((point) => y(point[key]));
  };
  const marketY = Math.min(...heights("market", nameX - 108, nameX)) - 8;
  let leaseY = Math.max(...heights("value", nameX - leaseWidth, nameX)) + 18;
  const tall = (leaseLines.length - 1) * 15;
  if (asking !== null && y(asking) > leaseY - 14 && y(asking) < leaseY + tall + 5) leaseY = y(asking) + 16;
  leaseY = Math.min(leaseY, HEIGHT - BOTTOM - 2 - tall);

  const right = years < 4;
  const priceX = x(years) + (right ? 9 : -9);
  const [from, to] = right ? [priceX, priceX + 46] : [priceX - 46, priceX];
  let priceY = Math.min(...heights("value", from, to)) - 10;
  const sold = path.find((point) => point.year === years);
  if (sold && y(sold.value) - y(sold.market) < 28) priceY = Math.min(...heights("market", from, to)) - 9;
  if (to > nameX - 110 && Math.abs(priceY - marketY) < 16) priceY = marketY - 16;
  return { nameX, marketY, leaseY, leaseLines, price: { x: priceX, y: priceY, textAnchor: right ? ("start" as const) : ("end" as const) } };
}

/** One flat's value year by year, like a share price, with the asking price as a level line. */
export function ValueGraph({ path, years, range, estimate, asking }: { path: ValuePoint[]; years: number; range: GraphRange; estimate: number; asking: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);
  const [looking, setLooking] = useState<number | null>(null);
  useEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const low = range.low * estimate;
  const high = range.high * estimate;
  const x = (year: number) => LEFT + (year / MAX_YEARS) * (width - LEFT - RIGHT);
  const y = (value: number) => TOP + ((high - value) / (high - low)) * (HEIGHT - TOP - BOTTOM);
  const draw = (points: ValuePoint[], key: "value" | "market") => points.map((point, index) => `${index ? "L" : "M"}${x(point.year).toFixed(1)} ${y(point[key]).toFixed(1)}`).join("");
  const gap = (points: ValuePoint[]) => `${draw(points, "market")}${draw([...points].reverse(), "value").replace("M", "L")}Z`;

  const step = STEPS.find((size) => (high - low) / size <= 5) ?? STEPS[STEPS.length - 1];
  const levels: number[] = [];
  for (let level = Math.ceil(low / step) * step; level <= high; level += step) levels.push(level);

  const parts = [["", path.filter((point) => point.year <= years)], ["is-later", path.filter((point) => point.year >= years)]] as const;
  const end = path.find((point) => point.year === years);
  const last = path[path.length - 1]?.year ?? 0;
  const seen = looking === null ? undefined : path.find((point) => point.year === looking);
  const label = placeLabels({ path, years, width, asking, x, y });
  const nearEdge = years > MAX_YEARS * 0.7;

  const look = (year: number) => setLooking(Math.max(0, Math.min(last, Math.round(year))));
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const edge = event.currentTarget.getBoundingClientRect().left;
    look(((event.clientX - edge - LEFT) / (width - LEFT - RIGHT)) * MAX_YEARS);
  };
  const press = (event: KeyboardEvent) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!move) return;
    event.preventDefault();
    look((looking ?? years) + move);
  };

  const summary = end ? `${short(estimate)} today to about ${short(end.value)} ${inYears(years).toLowerCase()}. With market growth alone it would be ${short(end.market)}.${asking ? ` The asking price is ${short(asking)}.` : ""}` : "";
  return (
    <div ref={box} className="nh-vg" role="img" aria-label={seen ? `${inYears(seen.year)}: ${short(seen.value)}. With market growth alone, ${short(seen.market)}.` : summary} tabIndex={0} onPointerMove={point} onPointerDown={point} onPointerLeave={() => setLooking(null)} onBlur={() => setLooking(null)} onKeyDown={press}>
      <svg viewBox={`0 0 ${width} ${HEIGHT}`} aria-hidden="true">
        {levels.map((level) => (
          <g key={level}>
            <line className="is-grid" x1={LEFT} x2={width - RIGHT} y1={y(level)} y2={y(level)} />
            <text x={LEFT - 8} y={y(level) + 4} textAnchor="end">{short(level)}</text>
          </g>
        ))}
        {TICKS.map((year) => <text key={year} x={x(year)} y={HEIGHT - 5} textAnchor={year === MAX_YEARS ? "end" : "middle"}>{year === 0 ? "Today" : `${year} yr`}</text>)}
        {parts.map(([later, points]) => points.length > 1 && (
          <g key={later} className={later}>
            <path className="is-lease" d={gap(points)} />
            <path className="is-market" d={draw(points, "market")} />
          </g>
        ))}
        {asking !== null && <line className="is-asking" x1={LEFT} x2={width - RIGHT} y1={y(asking)} y2={y(asking)} />}
        {parts.map(([later, points]) => points.length > 1 && <path key={later} className={`is-value ${later}`} d={draw(points, "value")} />)}
        <line className="is-sell" x1={x(years)} x2={x(years)} y1={TOP - 4} y2={HEIGHT - BOTTOM} />
        <text x={x(years) + (nearEdge ? -6 : 6)} y={TOP - 4} textAnchor={nearEdge ? "end" : "start"}>You sell</text>
        {seen && <line className="is-hair" x1={x(seen.year)} x2={x(seen.year)} y1={TOP} y2={HEIGHT - BOTTOM} />}
        {end && !seen && (
          <>
            <circle cx={x(years)} cy={y(end.value)} r={5.5} />
            <text className="is-end" {...label.price}>{short(end.value)}</text>
          </>
        )}
        {!seen && (
          <>
            <text className="is-name" x={label.nameX} y={label.marketY} textAnchor="end">Market value only</text>
            {label.leaseLines.map((words, index) => <text key={words} className="is-name" x={label.nameX} y={label.leaseY + index * 15} textAnchor="end">{words}</text>)}
          </>
        )}
        {seen && <circle cx={x(seen.year)} cy={y(seen.value)} r={5} />}
      </svg>
      {seen && (
        <div className="nh-vg-tip" style={x(seen.year) > width / 2 ? { right: width - x(seen.year) + 10 } : { left: x(seen.year) + 10 }}>
          <b>{inYears(seen.year)}: {short(seen.value)}</b>
          {seen.year > 0 && <span>Market value only: {short(seen.market)}</span>}
          {seen.year > 0 && <span>Lost to the lease: {short(Math.max(0, seen.market - seen.value))}</span>}
        </div>
      )}
    </div>
  );
}
