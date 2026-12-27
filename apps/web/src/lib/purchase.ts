// What buying a flat, living in it and selling it does to the buyer's own money. The
// "Investment potential" card shows it, and `standardNetGain` is what the ranking and the table use.
// apps/api/app/engines/future_value.py works out the same figure: keep the two in step.
import { STANDARD_GROWTH, STANDARD_YEARS, leaseTooShort, projectValue, type ValueFlat } from "./future-value";

/** HDB owners must live in a resale flat for 5 years before selling it. */
export const MIN_STAY = 5;
export const HDB_LOAN_RATE = 2.6;
export const BANK_LOAN_RATE = 2;
/** HDB lends for 25 years at most, banks for 30 on an HDB flat. */
export const HDB_MAX_LENGTH = 25;
export const MAX_LENGTH = 30;
export const USUAL_AGENT_FEE = 2;

const hundreds = (value: number) => Math.round(value / 100) * 100;

/** Past 25 years only banks lend on an HDB flat, and at most 55% of the price (MAS). */
export const loanShare = (lengthYears: number) => (lengthYears > HDB_MAX_LENGTH ? 0.55 : 0.75);

/** Buyer's stamp duty for homes, from IRAS: each band of the price and its rate. */
const DUTY_BANDS = [[180_000, 0.01], [180_000, 0.02], [640_000, 0.03], [500_000, 0.04], [1_500_000, 0.05], [Infinity, 0.06]] as const;

export function stampDuty(price: number) {
  let left = price;
  let duty = 0;
  for (const [band, rate] of DUTY_BANDS) {
    duty += Math.min(left, band) * rate;
    left = Math.max(0, left - band);
  }
  return duty;
}

/**
 * The sale price from the figures as shown: today's estimate to the nearest $100, times the
 * total percentage. Anyone can check it with a calculator.
 */
export function salePrice(estimate: number, { total }: Pick<ReturnType<typeof projectValue>, "total">) {
  const today = hundreds(estimate);
  return { today, percent: 100 + total, price: hundreds((today * (100 + total)) / 100) };
}

export type PurchaseTerms = { years: number; ratePercent: number; lengthYears: number; feePercent: number };

/** Every line of the sum, to the nearest $100. Totals add the rounded lines, so they always match. */
export function purchaseResult(asking: number, sale: number, { years, ratePercent, lengthYears, feePercent }: PurchaseTerms) {
  const share = loanShare(lengthYears);
  const loan = asking * share;
  const rate = ratePercent / 1200;
  const payments = lengthYears * 12;
  const paidMonths = Math.min(years * 12, payments);
  const monthly = rate ? (loan * rate) / (1 - (1 + rate) ** -payments) : loan / payments;
  const grown = (1 + rate) ** paidMonths;
  const balance = rate ? loan * grown - (monthly * (grown - 1)) / rate : loan - monthly * paidMonths;

  const downPayment = hundreds(asking - loan);
  const duty = hundreds(stampDuty(asking));
  const loanPayments = hundreds(monthly * paidMonths);
  const owed = paidMonths === payments ? 0 : hundreds(balance);
  const repaid = hundreds(loan) - owed;
  const fee = hundreds((sale * feePercent) / 100);
  const putIn = downPayment + duty + loanPayments;
  const getBack = sale - fee - owed;
  return {
    downPercent: Math.round((1 - share) * 100), monthly: Math.round(monthly), paidYears: paidMonths / 12,
    downPayment, repaid, interest: loanPayments - repaid, duty, putIn,
    sale, fee, owed, getBack,
    result: getBack - putIn,
  };
}

/** The prices the card accepts, which cover every HDB resale flat. */
export const MIN_PRICE = 100_000;
export const MAX_PRICE = 3_000_000;

/**
 * The most a buyer can pay and still get back what they put in, to the nearest $100 below.
 * Paying more always means a worse result, so halving the range finds it. Null when even the
 * lowest or highest price the card accepts doesn't break even.
 */
function breakEvenPrice(sale: number, terms: PurchaseTerms) {
  const gains = (price: number) => purchaseResult(price, sale, terms).result >= 0;
  if (!gains(MIN_PRICE) || gains(MAX_PRICE)) return null;
  let low = MIN_PRICE / 100;
  let high = MAX_PRICE / 100;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (gains(middle * 100)) low = middle;
    else high = middle;
  }
  return low * 100;
}

/**
 * The break-even price as a sum: the sale price less what buying and owning the flat costs at
 * that price. The down payment and the loan are the price itself, so they aren't costs.
 * Interest takes up the rounding, a few hundred dollars at most, so the lines always add up.
 */
export function breakEven(sale: number, terms: PurchaseTerms) {
  const price = breakEvenPrice(sale, terms);
  if (price === null) return null;
  const { fee, duty } = purchaseResult(price, sale, terms);
  return { price, fee, duty, interest: sale - fee - duty - price };
}

/** What the card starts from: 10 years, an HDB loan over 25 years and a 2% agent fee. */
export const STANDARD_TERMS: PurchaseTerms = { years: STANDARD_YEARS, ratePercent: HDB_LOAN_RATE, lengthYears: HDB_MAX_LENGTH, feePercent: USUAL_AGENT_FEE };

/** What the buyer makes or loses at the asking price, with the choices the card starts from. */
export function standardNetGain({ estimate, leaseYears, asking }: Omit<ValueFlat, "id" | "name">) {
  if (estimate === null || leaseYears === null || !asking || leaseTooShort(leaseYears)) return null;
  return purchaseResult(asking, salePrice(estimate, projectValue(estimate, leaseYears, STANDARD_YEARS, STANDARD_GROWTH)).price, STANDARD_TERMS).result;
}
