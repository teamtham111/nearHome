// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { FeatureCards, SAVED_PLACES, SCHOOLS_WITHIN_1KM } from "@/components/feature-cards";
import data from "@/data/nearby-amenities.json";
import { buildResultsPreview } from "@/demo/fixtures";
import { flatAmenities } from "@/lib/amenity-trips";
import { AMENITY_GROUPS, findBlock, type AmenityData } from "@/lib/nearby-amenities";

// The cards never come close to the screen, so nothing is fetched.
beforeEach(() => vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = () => render(<QueryClientProvider client={new QueryClient()}><FeatureCards /></QueryClientProvider>);
const figures = (title: string) => [...screen.getByRole("heading", { level: 3, name: title }).closest("article")!.querySelectorAll("dd")].map((cell) => [cell.textContent, cell.className]);

it("shows six cards that each open their section of the sample comparison", () => {
  show();
  const links = screen.getAllByRole("heading", { level: 3 }).map((heading) => within(heading).getByRole("link"));
  expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Value for money", "/sample-comparison#sec-fair-price"],
    ["Investment potential", "/sample-comparison#sec-value"],
    ["Public transport connectivity", "/sample-comparison#sec-transport"],
    ["Driving connectivity", "/sample-comparison#sec-driving"],
    ["Nearby amenities", "/sample-comparison#sec-amenities"],
    ["School access", "/sample-comparison#sec-schools"],
  ]);
});

it("contrasts the two sample flats", () => {
  show();
  expect(figures("Value for money")).toEqual([["5.4% below", "nh-rc-better"], ["3.7% above", "nh-rc-worse"]]);
  expect(figures("Investment potential")).toEqual([["+$24,800", "nh-rc-better"], ["−$121,600", "nh-rc-worse"]]);
  expect(figures("Public transport connectivity")).toEqual([["Bottom 14%", "nh-rc-worse"], ["Top 15%", "nh-rc-better"]]);
  expect(screen.getByRole("img", { name: /Net gain by the year you sell/ }).getAttribute("aria-label")).toContain("470 Segar Road: +$14.8k after 5 years, +$36.9k after 15 years.");
});

it("keeps the saved counts in step with the places and schools data", () => {
  const amenities = data as unknown as AmenityData;
  const { comparison, session } = buildResultsPreview("BOTH");
  const places = session.listings.map((listing) => {
    const { groups } = flatAmenities(amenities, findBlock(amenities, listing.address!)!, "walk");
    return AMENITY_GROUPS.reduce((total, group) => total + groups[group].within, 0);
  });
  expect(places).toEqual(SAVED_PLACES);
  expect(session.listings.map((listing) => comparison.schools_by_listing![listing.listing_id].schools_within_1km)).toEqual(SCHOOLS_WITHIN_1KM);
});
