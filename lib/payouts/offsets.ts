/**
 * Offsets — Therapist Agreement §7.5 — the plain parts: the shape of one, and
 * the deduction rule, which the confirm dialog in the browser and the server
 * action that records the payment both need to get the same figure.
 * The database side is in ./adjustments.ts.
 */

export interface PayoutOffset {
  id: string;
  practitionerId: string;
  /** The deduction in shekels, always positive. */
  amount: number;
  reason: string;
  createdAt: string;
  appliedAt: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
}

export type OffsetState = "open" | "applied" | "released";

export function offsetState(offset: Pick<PayoutOffset, "appliedAt" | "releasedAt">): OffsetState {
  if (offset.releasedAt) return "released";
  if (offset.appliedAt) return "applied";
  return "open";
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Which open offsets a payment of `gross` to one therapist deducts: oldest
 * first, each in full, for as long as the payment covers them. The first one
 * that doesn't fit stops the run — it and everything after it wait for a later
 * payment, so offsets are always settled in the order they were added.
 */
export function offsetsCoveredBy<T extends { amount: number }>(openOldestFirst: T[], gross: number): T[] {
  const covered: T[] = [];
  let remaining = round2(gross);
  for (const offset of openOldestFirst) {
    if (offset.amount > remaining) break;
    covered.push(offset);
    remaining = round2(remaining - offset.amount);
  }
  return covered;
}
