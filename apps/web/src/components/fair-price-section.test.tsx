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
  expect(rows()).toEqual(["$520,000", "$520,000", "$508,000", "$502,000", "$488,000", "$480,000"]);
  expect(screen.getAllByRole("listitem")[3].textContent).toContain("Floors 7 to 9, 91 sqm");
  expect(screen.getAllByRole("listitem")[5].textContent).toContain("90 sqm");
  fireEvent.click(screen.getByRole("button", { name: "Most recent" }));
  expect(rows()).toEqual(["$480,000", "$508,000", "$502,000", "$520,000", "$520,000", "$488,000"]);
  expect(months()).toEqual(["This flat", "Dec 2026", "Dec 2026", "Nov 2026", "Oct 2026", expect.stringMatching(/^Sept? 2026$/)]);
});
