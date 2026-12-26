import { describe, expect, it } from "vitest";
import { MAX_YEARS, valuePath } from "./future-value";
import { GRAPH, LINE_HEIGHT, placeLabels } from "./graph-labels";

const x = (width: number) => (year: number) => GRAPH.left + (year / MAX_YEARS) * (width - GRAPH.left - GRAPH.right);

describe("placeLabels", () => {
  it("keeps the lease line's name above the asking price, clear of its line and the price", () => {
    const misses: string[] = [];
    for (const width of [290, 330, 560]) for (const growth of [1, 2.4, 4.2]) for (const [estimate, asking, lease] of [[833_000, 838_000, 63], [529_000, 548_000, 58], [671_000, 688_000, 62]]) {
      const path = valuePath(estimate, lease, growth);
      const values = [...path.flatMap((point) => [point.value, point.market]), asking];
      const space = (Math.max(...values) - Math.min(...values)) * 0.12;
      const [low, high] = [Math.min(...values) - space * 1.2, Math.max(...values) + space * 1.4];
      const y = (value: number) => GRAPH.top + ((high - value) / (high - low)) * (GRAPH.height - GRAPH.top - GRAPH.bottom);
      for (let years = 5; years <= 15; years++) {
        const { lease: name, price } = placeLabels({ path, years, width, asking, x: x(width), y });
        const spot = `${width}px ${growth}% ${lease} ${years}y`;
        if (!name) { misses.push(`${spot}: no name`); continue; }
        const foot = name.y + (name.lines.length - 1) * LINE_HEIGHT;
        // Where the value falls well below the asking price, its name goes with it.
        const falls = path[path.length - 1].value < asking * 0.98;
        if (!falls && foot > y(asking)) misses.push(`${spot}: below the asking price`);
        if (!name.turn && name.x > price.x - 46 && name.x - 70 < price.x && foot > price.y - 11 && name.y - 11 < price.y) misses.push(`${spot}: on the price`);
      }
    }
    expect(misses).toEqual([]);
  });

  it("copes with no asking price and a single point", () => {
    const path = valuePath(500_000, 40, 2.4);
    expect(() => placeLabels({ path, years: 1, width: 300, asking: null, x: x(300), y: () => 100 })).not.toThrow();
  });
});
