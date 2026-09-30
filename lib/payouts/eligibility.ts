/**
 * Which sessions Heali owes a therapist for — the one place that rule lives.
 * lib/payouts/amounts.ts says how much; this says whether at all. Every screen
 * that pays or shows pay (admin payouts, finance, invoices, and the therapist's
 * own income page and invoice) filters through here, so they always agree.
 *
 * Therapist Agreement of 16.09.2026:
 *  - §7.1 a session is verified by the patient scanning the QR code;
 *  - §7.2 a manual attendance report counts only once an admin approved it;
 *  - §8.2 a late cancellation or a no-show pays what the session would have,
 *    once it was reported and approved;
 *  - §8.3 a session the therapist cancelled pays nothing;
 *  - §4.3 a request the therapist never answered expires, and pays nothing;
 *  - §7.4 an amount in dispute may be withheld until the inquiry ends.
 *
 * So a session is EARNED when its QR was scanned, or when an admin approved an
 * attendance / no-show / late-cancellation report on it — and never when the
 * therapist cancelled it or it expired. It is PAYABLE when it is earned and not
 * on hold. A held session is still earned: it shows on the payout screens,
 * flagged, and becomes payable the moment the hold is released.
 *
 * Plain functions, no server import: the rule is the same on both sides.
 */

/** Outcome reports that pay the therapist once an admin approved them. */
export const PAYABLE_OUTCOME_REPORTS = ["attended", "no_show", "late_cancel"] as const;
export type PayableOutcomeReport = (typeof PAYABLE_OUTCOME_REPORTS)[number];

/** The booking columns the rule reads — add them to any select it runs on. */
export const PAYOUT_ELIGIBILITY_COLUMNS =
  "qr_scanned_at, outcome_report, outcome_review_status, payout_held_at, payout_hold_reason, practitioner_canceled_at, expired_at";

export interface PayoutEligibilityFields {
  qr_scanned_at?: unknown;
  outcome_report?: unknown;
  outcome_review_status?: unknown;
  payout_held_at?: unknown;
  practitioner_canceled_at?: unknown;
  expired_at?: unknown;
}

/** Why a session is earned, for the screens that say so. */
export type EarnedBasis = "qr" | PayableOutcomeReport;

/** The session happened, or counts as if it had — held or not. */
export function isEarned(booking: PayoutEligibilityFields): boolean {
  return earnedBasis(booking) !== null;
}

/** Earned and not on hold: what an admin may pay out now. */
export function isPayable(booking: PayoutEligibilityFields): boolean {
  return isEarned(booking) && !booking.payout_held_at;
}

export function isOnHold(booking: PayoutEligibilityFields): boolean {
  return Boolean(booking.payout_held_at);
}

/** What made the session earned, or null when it isn't. QR wins over a report. */
export function earnedBasis(booking: PayoutEligibilityFields): EarnedBasis | null {
  if (booking.practitioner_canceled_at || booking.expired_at) return null;
  if (booking.qr_scanned_at) return "qr";
  if (
    booking.outcome_review_status === "approved" &&
    (PAYABLE_OUTCOME_REPORTS as readonly unknown[]).includes(booking.outcome_report)
  ) {
    return booking.outcome_report as PayableOutcomeReport;
  }
  return null;
}

/**
 * The query builders these helpers accept. Structural, so it fits the untyped
 * supabase-js builder without importing its generics.
 */
interface EligibilityFilterable<Q> {
  is(column: string, value: null): Q;
  or(filters: string): Q;
}

/**
 * The EARNED rule as a filter on a `bookings` query — held sessions included.
 * Uses the query's one `.or()`, so don't combine it with another.
 */
export function whereEarned<Q extends EligibilityFilterable<Q>>(query: Q): Q {
  return query
    .is("practitioner_canceled_at", null)
    .is("expired_at", null)
    .or(
      `qr_scanned_at.not.is.null,and(outcome_review_status.eq.approved,outcome_report.in.(${PAYABLE_OUTCOME_REPORTS.join(",")}))`
    );
}

/** The PAYABLE rule as a filter: earned and not on hold. */
export function wherePayable<Q extends EligibilityFilterable<Q>>(query: Q): Q {
  return whereEarned(query).is("payout_held_at", null);
}
