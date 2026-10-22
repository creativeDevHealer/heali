/**
 * Heali for Business credits — client notes 2026-10-20 §8: "a credit costs
 * ₪250 including VAT".
 *
 * Organisations allocate whole credits per employee — in Heali Gifts and in
 * Heali Monthly alike. Amounts are still stored in shekels (credit count ×
 * price), so the wallet, invoices and reports are unchanged; this module is
 * the one place that turns between the two. No imports, so both the wizard in
 * the browser and the server actions can use it.
 */

/** The shipped credit price; admin can change it (b2b_credit_price). */
export const DEFAULT_CREDIT_PRICE = 250;

/** Whether a shekel amount is a whole, positive number of credits. */
export function isWholeCredits(amount: number, creditPrice: number): boolean {
  if (!(amount > 0) || !(creditPrice > 0)) return false;
  const credits = amount / creditPrice;
  return Math.abs(credits - Math.round(credits)) < 1e-9;
}

/** The fewest whole credits that meet a shekel minimum — never fewer than one. */
export function minimumCredits(minAmount: number, creditPrice: number): number {
  return Math.max(1, Math.ceil(minAmount / creditPrice - 1e-9));
}

/** That minimum, back in shekels. */
export function minimumCreditAmount(minAmount: number, creditPrice: number): number {
  return minimumCredits(minAmount, creditPrice) * creditPrice;
}
