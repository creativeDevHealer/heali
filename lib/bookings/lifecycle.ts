/**
 * The booking lifecycle rules from the client's Terms of Use (§5, §6, §10) and
 * Therapist Agreement (§4, §7, §8), 16.09.2026 — the constants and the pure
 * derivations, safe to import from client and server alike.
 *
 * The side effects (expiring a request, settling money, telling people) live in
 * `lib/bookings/request-expiry.ts` and the server actions that call it.
 */

/** A request still waiting on the therapist's answer. */
export const AWAITING_APPROVAL_STATUSES = ["requested", "pending_practitioner_approval"] as const;

/** Terms §5.2 / Agreement §4.2–4.3 — the therapist has this long to answer a request. */
export const REQUEST_EXPIRY_HOURS = 24;

/** Terms §10.1–10.2 — cancelling is free until this long before the session. */
export const FREE_CANCELLATION_HOURS = 24;

/**
 * Stored in `cancellation_reason` when a request lapses. `expired_at` is the
 * real marker; this keeps the reason column honest for anyone reading it alone.
 */
export const BOOKING_EXPIRED_REASON = "expired_no_response";

/** What happened to a session the QR scan didn't verify — `bookings.outcome_report`. */
export type OutcomeReport = "attended" | "no_show" | "late_cancel";

/** `bookings.outcome_review_status`. */
export type OutcomeReviewStatus = "pending" | "approved" | "rejected";

/** A therapist files these two; `late_cancel` is filed by the late cancellation itself. */
export const THERAPIST_REPORTS = ["attended", "no_show"] as const;
export type TherapistReport = (typeof THERAPIST_REPORTS)[number];

/**
 * The extra state a booking's plain status doesn't carry. Shown beside (or
 * instead of) the status badge; keys into `bookingLifecycle.label`.
 */
export type LifecycleLabel =
  | "expired"
  | "late_canceled"
  | "practitioner_canceled"
  | "no_show"
  | "report_pending"
  | "report_rejected";

/**
 * One definition of the lifecycle label, so the therapist dashboard, the
 * patient's list and the admin screens can't drift into different readings.
 *
 * Order matters: how a booking ended outranks a report on it, and an approved
 * attendance report needs no label — it reads as the completed session it is.
 */
export function deriveLifecycleLabel(booking: {
  expiredAt?: string | null;
  lateCanceledAt?: string | null;
  practitionerCanceledAt?: string | null;
  outcomeReport?: string | null;
  outcomeReviewStatus?: string | null;
}): LifecycleLabel | null {
  if (booking.expiredAt) return "expired";
  if (booking.practitionerCanceledAt) return "practitioner_canceled";
  if (booking.lateCanceledAt) return "late_canceled";
  if (booking.outcomeReport === "no_show" && booking.outcomeReviewStatus === "approved") {
    return "no_show";
  }
  if (booking.outcomeReport && booking.outcomeReviewStatus === "pending") return "report_pending";
  if (booking.outcomeReport && booking.outcomeReviewStatus === "rejected") return "report_rejected";
  return null;
}

/**
 * When a request lapses: 24 hours after it started waiting, or when the session
 * itself begins if that is sooner — a request for this afternoon cannot still be
 * open tonight.
 *
 * A request starts waiting when it is made, and again when the patient moves it
 * (`rescheduled_at`) — a reschedule sends it back through approval.
 */
export function requestDeadlineMs(args: {
  createdAt: string;
  rescheduledAt?: string | null;
  /** UTC ms of the session start — `israelWallClockToUtc(date, time)`. */
  sessionAtMs: number;
}): number {
  const waitingSince = Math.max(
    new Date(args.createdAt).getTime(),
    args.rescheduledAt ? new Date(args.rescheduledAt).getTime() : 0
  );
  const lapse = waitingSince + REQUEST_EXPIRY_HOURS * 60 * 60 * 1000;
  return Number.isFinite(args.sessionAtMs) ? Math.min(lapse, args.sessionAtMs) : lapse;
}
