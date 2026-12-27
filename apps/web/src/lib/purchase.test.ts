import { describe, expect, it } from "vitest";
import { projectValue } from "./future-value";
import { futureValueScore } from "./methodology-scoring";
import { breakEven, loanShare, purchaseResult, salePrice, stampDuty, standardNetGain } from "./purchase";

const TERMS = { years: 10, ratePercent: 2.6, lengthYears: 25, feePercent: 2 };

describe("the sale price", () => {
  it("can be checked by hand from the figures shown", () => {
    const projected = projectValue(832_600, 63, 10, 2.4);
    expect(projected).toMatchObject({ market: 26.8, lease: -19.3, total: 7.5 });
    expect(salePrice(832_600, projected)).toEqual({ today: 832_600, percent: 107.5, price: 895_000 });
  });
});

describe("the purchase", () => {
  it("gives the comparison table the result the card starts from", () => {
    const flat = { id: "a", name: "A", estimate: 832_600, leaseYears: 63, asking: 838_000 };
    expect(standardNetGain(flat)).toBe(-118_900);
    // The API ranks by the same figures, pinned in apps/api/app/tests/test_engines.py.
    expect(standardNetGain({ ...flat, asking: 600_000 })).toBe(165_500);
    expect(futureValueScore(-118_900)).toBeCloseTo(20.3, 1);
    expect(futureValueScore(0)).toBe(50);
    expect(standardNetGain({ ...flat, asking: null })).toBeNull();
    expect(standardNetGain({ ...flat, leaseYears: 49 })).toBeNull();
  });

  it("adds up to the result shown for the Bishan sample", () => {
    const sum = purchaseResult(838_000, 895_000, TERMS);
    expect(sum.putIn).toBe(sum.downPayment + sum.repaid + sum.interest + sum.duty);
    expect(sum.getBack).toBe(sum.sale - sum.fee - sum.owed);
    expect(sum).toMatchObject({ putIn: 571_400, getBack: 452_500, result: -118_900, monthly: 2_851 });
  });

  it("works out buyer's stamp duty band by band", () => {
    expect(stampDuty(180_000)).toBe(1_800);
    expect(stampDuty(500_000)).toBe(9_600);
    expect(stampDuty(1_000_000)).toBe(24_600);
    expect(stampDuty(1_100_000)).toBe(28_600);
  });

  it("asks for a bigger down payment on a loan past 25 years", () => {
    expect(loanShare(25)).toBe(0.75);
    expect(loanShare(26)).toBe(0.55);
    expect(purchaseResult(600_000, 600_000, { ...TERMS, lengthYears: 30 })).toMatchObject({ downPercent: 45, downPayment: 270_000 });
  });

  it("stops the payments once the loan is paid off", () => {
    const sum = purchaseResult(600_000, 600_000, { ...TERMS, years: 15, lengthYears: 10 });
    expect(sum).toMatchObject({ owed: 0, paidYears: 10, repaid: 450_000 });
  });

  it("finds the price that breaks even", () => {
    for (const terms of [TERMS, { ...TERMS, years: 5, lengthYears: 30 }, { ...TERMS, years: 15, feePercent: 0 }]) {
      const { price, fee, interest, duty } = breakEven(895_000, terms)!;
      expect(895_000 - fee - interest - duty).toBe(price);
      expect(Math.abs(purchaseResult(price, 895_000, terms).interest - interest)).toBeLessThanOrEqual(300);
      expect(price).toBeLessThan(895_000);
      expect(Math.abs(purchaseResult(price, 895_000, terms).result)).toBeLessThanOrEqual(300);
      expect(purchaseResult(price + 2_000, 895_000, terms).result).toBeLessThan(0);
    }
    expect(breakEven(50_000, TERMS)).toBeNull();
  });

  it("charges no interest at 0%", () => {
    expect(Math.abs(purchaseResult(600_000, 600_000, { ...TERMS, ratePercent: 0 }).interest)).toBeLessThanOrEqual(100);
  });
});
