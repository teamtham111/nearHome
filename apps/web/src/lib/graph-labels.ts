import type { ValuePoint } from "./future-value";

/** The space the value graph draws in, in pixels. */
export const GRAPH = { height: 250, left: 54, right: 12, top: 18, bottom: 26 };
/** Space between the two lines of a name that doesn't fit on one. */
export const LINE_HEIGHT = 15;

/** Each line of the name with its width at the graph's text size. */
const TWO_LINES = [["Market value with", 105], ["lease decay", 70]] as const;
const ONE_LINE = [["Market value with lease decay", 181]] as const;
const LETTER_HEIGHT = 11;
const PRICE_WIDTH = 46;

type Input = { path: ValuePoint[]; years: number; width: number; asking: number | null; x: (year: number) => number; y: (value: number) => number };
type Spot = { cost: number; x: number; y: number; turn: number; lines: string[] };

/**
 * Names each line and puts the sale price above its dot. The lease line's name sits as close to that line as it can,
 * above the asking price, wherever it clears the price, the asking price and the market line.
 */
export function placeLabels({ path, years, width, asking, x, y }: Input) {
  const last = path[path.length - 1];
  const edge = x(last.year);
  /** The height of a line at one point across the graph. */
  const at = (key: "value" | "market", across: number) => {
    if (path.length < 2) return y(last[key]);
    const year = Math.max(0, Math.min(last.year, (across - x(0)) / (x(1) - x(0))));
    const index = Math.min(path.length - 2, Math.floor(year));
    return y(path[index][key] + (path[index + 1][key] - path[index][key]) * (year - index));
  };
  const heights = (key: "value" | "market", from: number, to: number) =>
    [at(key, from), at(key, to), ...path.filter((point) => x(point.year) > from && x(point.year) < to).map((point) => y(point[key]))];

  const marketX = Math.max(edge, GRAPH.left + 112);
  const marketY = Math.min(...heights("market", marketX - 108, marketX)) - 8;
  const askingY = asking === null ? null : y(asking);

  const toRight = years < 4;
  const priceX = x(years) + (toRight ? 9 : -9);
  const [priceFrom, priceTo] = toRight ? [priceX, priceX + PRICE_WIDTH] : [priceX - PRICE_WIDTH, priceX];
  let priceY = Math.min(...heights("value", priceFrom, priceTo)) - 10;
  if (askingY !== null && askingY > priceY - 13 && askingY < priceY + 4) priceY = askingY - 6;
  if (priceY - 13 < Math.max(...heights("market", priceFrom, priceTo))) priceY = Math.min(...heights("market", priceFrom, priceTo)) - 9;
  if (priceTo > marketX - 110 && Math.abs(priceY - marketY) < 16) priceY = marketY - 16;

  // Try every spot and keep the cheapest: near the line and its end, level, and above the asking price.
  let best: Spot | null = null;
  for (const lines of width < 340 ? [TWO_LINES] : [ONE_LINE, TWO_LINES]) {
    const extra = lines.length - 1;
    const wide = lines[0][1];
    for (let end = edge; end - wide >= GRAPH.left + 4; end -= 6) {
      const steps = Array.from({ length: 13 }, (_, index) => end - wide + (wide * index) / 12);
      for (const tilted of [false, true]) {
        const slope = tilted ? (at("value", end) - at("value", end - wide)) / wide : 0;
        const stretch = Math.hypot(1, slope);
        const line = steps.map((step) => at("value", step) - slope * (step - end));
        for (const under of [false, true]) {
          const start = under ? Math.max(...line) + (17 + extra * LINE_HEIGHT) * stretch : Math.min(...line) - 8;
          const base = extra * 4 + (tilted ? 12 : 0) + (edge - end) * 0.2 + (under ? 22 : 0);
          for (let far = 0; far <= 50 && (!best || base + far < best.cost); far++) {
            const foot = under ? start + far : start - far;
            let touchesMarket = false;
            const clear = lines.every(([, lineWidth], index) => steps.every((step) => {
              if (step < end - lineWidth - 9) return true;
              const low = foot + slope * (step - end) - (extra - index) * LINE_HEIGHT * stretch;
              const high = low - LETTER_HEIGHT * stretch;
              const market = at("market", step);
              if (high <= market + 1 && low >= market - 2) touchesMarket = true;
              const clearsValue = under ? high > at("value", step) + 3 : low + 4 < at("value", step);
              const onAsking = askingY !== null && askingY > high - 2 && askingY < low + 4;
              const onPrice = step < priceTo + 6 && step > priceFrom - 6 && high < priceY + 4 && low + 3 > priceY - 14;
              return low < GRAPH.height - GRAPH.bottom - 3 && clearsValue && !onAsking && !onPrice;
            }));
            if (!clear) continue;
            const belowAsking = askingY !== null && foot > askingY;
            // Below the asking price is the last resort, after touching the thin market line.
            const wrongSide = !belowAsking ? 0 : under ? 90 : askingY < at("value", end) ? 15 : 0;
            const cost = base + far + (touchesMarket ? 45 : 0) + wrongSide;
            if (!best || cost < best.cost) best = { cost, x: end, y: foot - extra * LINE_HEIGHT * stretch, turn: (Math.atan(slope) * 180) / Math.PI, lines: lines.map(([words]) => words) };
            break;
          }
        }
      }
    }
  }
  return { market: { x: marketX, y: marketY }, lease: best, price: { x: priceX, y: priceY, textAnchor: toRight ? ("start" as const) : ("end" as const) } };
}
