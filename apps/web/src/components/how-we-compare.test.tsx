// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { COMPARE_SECTIONS, HowWeCompare, SAMPLE_FLATS } from "@/components/how-we-compare";
import { DRIVING_MEASURES, TRANSPORT_MEASURES } from "@/components/result-cards";
import { buildResultsPreview } from "@/demo/fixtures";
import { leaseScore, spaceScore } from "@/lib/methodology-scoring";

afterEach(cleanup);

it("uses the same figures as the sample comparison", () => {
  const { session, comparison } = buildResultsPreview();
  const text = JSON.stringify(comparison);
  SAMPLE_FLATS.forEach((flat, index) => {
    const listing = session.listings[index];
    expect(listing.address).toContain(flat.address);
    expect([listing.asking_price, listing.floor_area_sqm, listing.remaining_lease_years]).toEqual([flat.asking, flat.area, flat.lease]);
    expect(text).toContain(`"central_estimate":${flat.estimate}`);
    const beats = (measures: Array<{ key: string }>) => measures.map(({ key }) => rankings(comparison)[index][key]);
    expect(beats(TRANSPORT_MEASURES)).toEqual(flat.transport);
    expect(beats(DRIVING_MEASURES)).toEqual(flat.driving);
  });
});

it("scores the sample flats like a real comparison", () => {
  const scores = buildResultsPreview().comparison.preference_scores.map((entry) => entry.all_priority_scores as Record<string, number>);
  SAMPLE_FLATS.forEach((flat, index) => {
    const average = (pcts: number[]) => Math.round(pcts.reduce((sum, pct) => sum + pct, 0) / pcts.length);
    expect(scores[index]).toMatchObject({
      SPACE: Math.round(spaceScore(flat.area)), LEASE: Math.round(leaseScore(flat.lease)),
      PUBLIC_TRANSPORT: average(flat.transport), DRIVING: average(flat.driving),
    });
  });
});

/** Every measurement's "better than" figure, one record per sample flat, wherever the comparison keeps them. */
function rankings(value: unknown): Array<Record<string, number>> {
  const found: Array<Record<string, number>> = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const { measurements } = node as { measurements?: Array<{ key: string; national: { better_than_pct: number } }> };
    if (Array.isArray(measurements)) found.push(Object.fromEntries(measurements.map(({ key, national }) => [key, national.better_than_pct])));
    else Object.values(node).forEach(walk);
  };
  walk(value);
  return found;
}

it("has every section in its side list, and works out the net gain", () => {
  const { container } = render(<HowWeCompare />);
  expect([...container.querySelectorAll("section")].map(({ id }) => id)).toEqual(COMPARE_SECTIONS.map(({ id }) => id));
  expect(screen.getAllByText("+$24,800").length).toBeGreaterThan(0);
  expect(container.querySelector("#investment")?.textContent).toContain("−$121,600");
});

it("switches the measure and its map", () => {
  const { container } = render(<HowWeCompare />);
  const driving = within(container.querySelector<HTMLElement>("#driving")!);
  fireEvent.click(driving.getByRole("button", { name: "Peak hour" }));
  expect(driving.getByRole("img", { name: /Peak hour/ }).getAttribute("src")).toBe("/how-we-compare/peak-hour.webp");
});
