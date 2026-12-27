export type Tone = "better" | "middle" | "worse" | null;

/** "Top X%" for blocks at or above the middle, "Bottom X%" below it. */
export function topBottomLabel(betterThanPct: number | null | undefined): string | null {
  if (betterThanPct == null || !Number.isFinite(betterThanPct)) return null;
  const beats = Math.max(0, Math.min(100, Math.floor(betterThanPct)));
  if (beats >= 50) return `Top ${Math.max(1, 100 - beats)}%`;
  return `Bottom ${Math.max(1, beats)}%`;
}

/** Best, weakest and in between, by value. Lines where fewer than two flats have a value, or all are equal, get no tone. */
export function tonesFor(values: Array<number | null | undefined>, higherIsBetter: boolean): Tone[] {
  const known = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (known.length < 2) return values.map(() => null);
  const best = higherIsBetter ? Math.max(...known) : Math.min(...known);
  const worst = higherIsBetter ? Math.min(...known) : Math.max(...known);
  if (best === worst) return values.map(() => null);
  return values.map((value) => (typeof value !== "number" || !Number.isFinite(value) ? null : value === best ? "better" : value === worst ? "worse" : "middle"));
}

export const toneClass = (tone: Tone) => (tone ? `nh-rc-${tone}` : "");

/** Words for how far the asking price is from the estimate: 2%, 5% and 10% bands. */
export function fairPriceVerdict(percentage: number | null): string | null {
  if (percentage === null || !Number.isFinite(percentage)) return null;
  const absolute = Math.abs(percentage);
  const side = percentage > 0 ? "above" : "below";
  if (absolute <= 2) return "In line with the estimate";
  if (absolute <= 5) return `Slightly ${side} the estimate`;
  if (absolute <= 10) return `${side === "above" ? "Above" : "Below"} the estimate`;
  return `Well ${side} the estimate`;
}

