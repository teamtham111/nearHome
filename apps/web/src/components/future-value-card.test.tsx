// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";

import { FutureValueCard } from "@/components/future-value-card";

it("explains each question when its i is tapped", () => {
  render(<FutureValueCard flats={[{ id: "a", name: "Flat A", estimate: 529_000, leaseYears: 58, asking: 548_000 }]} />);
  const purchase = screen.getByRole("button", { name: /How would my purchase do/ });
  fireEvent.click(purchase);
  expect(within(screen.getByRole("tooltip")).getByText(/compares the asking price/)).toBeTruthy();
  fireEvent.click(purchase);
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(screen.getByText("The asking price is $19,000 above our estimate, so you start behind.")).toBeTruthy();
});

it("names the years until you sell beside the lease they use up", () => {
  render(<FutureValueCard flats={[{ id: "a", name: "Flat A", estimate: 529_000, leaseYears: 58, asking: null }]} />);
  fireEvent.change(screen.getAllByLabelText(/Years until you sell/).at(-1)!, { target: { value: "1" } });
  expect(screen.getAllByRole("term").map((term) => term.textContent)).toContain("Lease after 1 year58to57 years left");
});

it("says why the value falls when the market is slow", () => {
  render(<FutureValueCard flats={[{ id: "a", name: "Flat A", estimate: 529_000, leaseYears: 58, asking: 548_000 }]} />);
  fireEvent.click(screen.getAllByRole("button", { name: "Slow 1.0%" }).at(-1)!);
  expect(screen.getByText("The shorter lease takes away more than market growth adds, so the value falls.")).toBeTruthy();
  expect(screen.getAllByRole("img", { name: /\$529k today to about .* in 10 years/ }).length).toBeGreaterThan(0);
});
