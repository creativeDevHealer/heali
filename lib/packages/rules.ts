/**
 * Package money rules — the arithmetic behind conversion (client notes
 * 2026-09-28 §3) and cancellation (Terms of Use 16.09.2026 §9).
 *
 * Pure and client-safe on purpose: the wallet shows a preview computed with
 * exactly these functions, and the server recomputes with them from the
 * database before anything is written, so what the patient confirms is what
 * happens.
 */

/** Terms §9.1 — a package can be cancelled within 14 days of the purchase. */
export const PACKAGE_REFUND_WINDOW_DAYS = 14;

/**
 * Terms §9.3 — a session already used is deducted at its regular price, and
 * never less than ₪350.
 */
export const USED_SESSION_MIN_VALUE = 350;

/** How many family members one package can be shared with (Terms §8.5). */
export const MAX_FAMILY_MEMBERS = 5;

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface ConversionOutcome {
  /** What the sessions being converted are worth. */
  value: number;
  /** Whole sessions of the target package that value buys. */
  sessions: number;
  /** The remainder, credited to the wallet. */
  credit: number;
}

/**
 * Value for value: remaining × the old price per session, spent on as many
 * whole sessions of the target as it covers; the rest becomes wallet credit.
 */
export function conversionOutcome(
  remainingSessions: number,
  oldPricePerSession: number,
  newPricePerSession: number
): ConversionOutcome {
  const value = round2(Math.max(0, remainingSessions) * Math.max(0, oldPricePerSession));
  if (!(newPricePerSession > 0)) return { value, sessions: 0, credit: value };
  // The epsilon keeps 1500 / 250 from landing on 5.999… and losing a session.
  const sessions = Math.floor(value / newPricePerSession + 1e-9);
  return { value, sessions, credit: round2(value - sessions * newPricePerSession) };
}

/** What a used session costs the refund: its regular price, at least ₪350. */
export function usedSessionValue(listPrice: number): number {
  return round2(Math.max(USED_SESSION_MIN_VALUE, Number.isFinite(listPrice) ? listPrice : 0));
}

export interface RefundOutcome {
  usedSessions: number;
  usedValue: number;
  fee: number;
  refund: number;
}

/**
 * Terms §9.3–9.5 — what was paid, less each used session at
 * max(₪350, its regular price), less the cancellation fee. Never negative.
 */
export function refundOutcome(
  amountPaid: number,
  usedListPrices: readonly number[],
  fee: number
): RefundOutcome {
  const usedValue = round2(usedListPrices.reduce((sum, price) => sum + usedSessionValue(price), 0));
  const safeFee = round2(Math.max(0, fee));
  return {
    usedSessions: usedListPrices.length,
    usedValue,
    fee: safeFee,
    refund: round2(Math.max(0, amountPaid - usedValue - safeFee)),
  };
}

/** The last moment a package bought at `purchasedAt` can be cancelled. */
export function refundDeadline(purchasedAt: string): string {
  const deadline = new Date(purchasedAt);
  deadline.setUTCDate(deadline.getUTCDate() + PACKAGE_REFUND_WINDOW_DAYS);
  return deadline.toISOString();
}

export function withinRefundWindow(purchasedAt: string, now: Date = new Date()): boolean {
  return now.getTime() <= new Date(refundDeadline(purchasedAt)).getTime();
}
