// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { FutureValueCard } from "@/components/future-value-card";

const BISHAN = { id: "a", name: "Flat A", estimate: 832_600, leaseYears: 63, asking: 838_000 };
const slide = (name: RegExp, value: string) => fireEvent.change(screen.getByRole("slider", { name }), { target: { value } });

afterEach(cleanup);

it("shows what goes in, what comes back and the sum of the two", () => {
  render(<FutureValueCard flats={[BISHAN]} />);
  expect(screen.getByText("You could lose about")).toBeTruthy();
  expect(screen.getAllByText("−$571,400")).toHaveLength(2);
  expect(screen.getByText("+$452,500")).toBeTruthy();
  expect(screen.getByText("= −$118,900")).toBeTruthy();
});

it("keeps the sale price working closed until it is opened, and open while a slider moves", () => {
  const { container } = render(<FutureValueCard flats={[BISHAN]} />);
  const made = container.querySelector("details")!;
  expect(made.open).toBe(false);
  expect(within(made).getByText("100% + 26.8% − 19.3% = 107.5%")).toBeTruthy();
  expect(within(made).getByText("$895,000")).toBeTruthy();
  made.open = true;
  expect(screen.getByText("Loan for the remaining 15 years")).toBeTruthy();
  slide(/How long/, "5");
  expect(screen.getByText("Loan for the remaining 20 years")).toBeTruthy();
  expect(container.querySelector("details")!.open).toBe(true);
  expect(within(made).getAllByRole("term").map((term) => term.textContent)).toContain("Lease decay:63to58 years");
});

it("shortens the loan to 25 years when the HDB loan is chosen", () => {
  render(<FutureValueCard flats={[BISHAN]} />);
  fireEvent.click(screen.getByRole("button", { name: "30 years" }));
  expect(screen.getByText("45% of the price, in cash or CPF")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "HDB loan 2.6%" }));
  expect(screen.getByText("25% of the price, in cash or CPF")).toBeTruthy();
});

it("marks the better flat, and says what is missing for the others", () => {
  render(<FutureValueCard flats={[BISHAN, { ...BISHAN, id: "b", asking: 900_000 }, { ...BISHAN, id: "c", asking: null }, { ...BISHAN, id: "d", leaseYears: 48 }]} />);
  expect(screen.getAllByText("Smallest loss")).toHaveLength(1);
  expect(screen.getByText("This needs the asking price.")).toBeTruthy();
  expect(screen.getByText(/would drop below 40 years/)).toBeTruthy();
});

it("tries another price, and goes back to the listed one", () => {
  render(<FutureValueCard flats={[BISHAN]} />);
  const field = screen.getByRole("textbox", { name: "Asking price" }) as HTMLInputElement;
  expect(field.value).toBe("838,000");
  fireEvent.change(field, { target: { value: "7" } });
  expect(screen.getByText("= −$118,900")).toBeTruthy();
  fireEvent.change(field, { target: { value: "$600,000" } });
  fireEvent.blur(field);
  expect(field.value).toBe("600,000");
  expect(screen.getByText("You could make about")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(field.value).toBe("838,000");
  expect(screen.getByText("= −$118,900")).toBeTruthy();
});

it("makes about nothing at the break-even price", () => {
  const { container } = render(<FutureValueCard flats={[BISHAN]} />);
  const working = container.querySelectorAll("details")[1];
  expect(working.open).toBe(false);
  expect([...working.querySelectorAll("dd")].reduce((sum, line) => sum + (line.textContent!.startsWith("−") ? -1 : 1) * Number(line.textContent!.replace(/[^\d]/g, "")), 0)).toBe(738_500);
  const price = within(working).getByText("= $738,500").textContent!.slice(2);
  fireEvent.change(screen.getByRole("textbox", { name: "Asking price" }), { target: { value: price } });
  expect(screen.getByText("The same as the asking price")).toBeTruthy();
  const result = Number(container.querySelector(".nh-vc-gain")!.textContent!.replace(/[^\d]/g, ""));
  expect(result).toBeLessThanOrEqual(300);
});

it("explains the result when its i is tapped", () => {
  render(<FutureValueCard flats={[BISHAN]} />);
  const info = screen.getByRole("button", { name: /You could lose about/ });
  fireEvent.click(info);
  expect(within(screen.getByRole("tooltip")).getByText(/starts from our own market estimate/)).toBeTruthy();
  fireEvent.click(info);
  expect(screen.queryByRole("tooltip")).toBeNull();
});
