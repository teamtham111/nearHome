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
