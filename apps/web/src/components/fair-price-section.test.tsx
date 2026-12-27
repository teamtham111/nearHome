// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { FairPriceSection } from "@/components/fair-price-section";
import { buildResultsPreview } from "@/demo/fixtures";

vi.mock("@/components/map-stage", () => ({ useNearView: () => false, SalesMapView: () => null }));
afterEach(cleanup);

it("sorts similar sales by price, or by date with the newest first and this flat on top", () => {
  const { comparison, session } = buildResultsPreview("BOTH");
  const [listing] = session.listings;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FairPriceSection flats={[{ id: listing.listing_id, name: "Flat A", address: "1 A Street" }]} listings={session.listings} fairPrice={comparison.fair_price_by_listing} status="COMPLETE" open={0} onOpen={() => {}} />
    </QueryClientProvider>,
  );
  const rows = () => screen.getAllByRole("listitem").map((row) => row.querySelector("b")?.textContent);
  const months = () => screen.getAllByRole("listitem").map((row) => row.querySelector("small")?.textContent);
  expect(rows()).toEqual(["$915,000", "$875,000", "$838,000", "$808,000", "$790,000", "$775,000"]);
  expect(screen.getAllByRole("listitem")[4].textContent).toContain("Floors 4 to 6, 102 sqm");
  expect(screen.getAllByRole("listitem")[2].textContent).toContain("112 sqm");
  fireEvent.click(screen.getByRole("button", { name: "Most recent" }));
  expect(rows()).toEqual(["$838,000", "$790,000", "$875,000", "$808,000", "$775,000", "$915,000"]);
  expect(months()).toEqual(["This flat", "Jun 2026", "May 2026", "May 2026", "May 2026", "Apr 2026"]);
});
