// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { FeatureCards } from "@/components/feature-cards";

// Nothing is ever close to the screen, so no map loads.
beforeEach(() => vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = () => render(<QueryClientProvider client={new QueryClient()}><FeatureCards /></QueryClientProvider>);

it("shows the comparison page's sections in its order, without their full lists", () => {
  const { container } = show();
  expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Value for money", "Investment potential", "Public transport connectivity", "Driving connectivity", "Nearby amenities", "School access"]);
  expect(container.querySelector(".nh-mp-list")).toBeNull();
  expect(screen.queryByText("Nearest stop")).toBeNull();
  expect(screen.getAllByRole("slider")).toHaveLength(5);
  expect(screen.queryByText("How we got the sale price")).toBeNull();
});

it("opens the chosen flat in every section", () => {
  const { container } = show();
  const driving = container.querySelector<HTMLElement>("#sec-driving")!;
  fireEvent.click(within(driving).getByRole("button", { name: /206 Serangoon Central/ }));
  const cards = [...container.querySelectorAll(".nh-mp-card")].filter((card) => card.textContent!.startsWith("206"));
  expect(cards).toHaveLength(5);
  expect(cards.every((card) => card.getAttribute("aria-pressed") === "true")).toBe(true);
});
