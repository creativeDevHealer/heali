import { pgTable, uuid, text, date, numeric, timestamp, integer, boolean, jsonb } from "drizzle-orm/pg-core";
import { users } from "./users";
import { practitionerProfiles } from "./practitioners";
import { treatmentDomains } from "./taxonomy";
import { bookingStatusEnum, paymentStatusEnum } from "./enums";
import { patientPackages } from "./packages";

export const bookings = pgTable("bookings", {
  id: uuid("id").primaryKey().defaultRandom(),
  patientId: uuid("patient_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  practitionerId: uuid("practitioner_id").notNull().references(() => practitionerProfiles.id, { onDelete: "cascade" }),
  domainId: uuid("domain_id").notNull().references(() => treatmentDomains.id),
  scheduledDate: date("scheduled_date").notNull(),
  scheduledTime: text("scheduled_time").notNull(), // "HH:MM"
  status: bookingStatusEnum("status").notNull().default("requested"),
  priceAtBooking: numeric("price_at_booking", { precision: 10, scale: 2 }).notNull(),
  paymentStatus: paymentStatusEnum("payment_status").notNull().default("pending"),
  paymentReference: text("payment_reference"),
  // CardCom integration: low_profile_id is the session created at booking
  // time; payment_token is the saved-card token used to charge at approval;
  // payment_transaction_id is the charged tranzaction ref (for refunds).
  paymentLowProfileId: text("payment_low_profile_id"),
  paymentToken: text("payment_token"),
  paymentTransactionId: text("payment_transaction_id"),
  paymentFailureReason: text("payment_failure_reason"),
  // Admin payouts: set when an admin batch-marks this booking's share as
  // wire-transferred to the practitioner. Unpaid bookings show up in the
  // /admin/payouts queue.
  paidOutAt: timestamp("paid_out_at", { withTimezone: true }),
  qrScannedAt: timestamp("qr_scanned_at", { withTimezone: true }),
  /**
   * Patient notes #50 — a patient may move an appointment once. Set the first
   * time they reschedule; its presence is what blocks a second attempt.
   */
  rescheduledAt: timestamp("rescheduled_at", { withTimezone: true }),
  cancellationReason: text("cancellation_reason"),
  /** The event in the therapist's Google Calendar, once the booking is confirmed. */
  googleEventId: text("google_event_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  /**
   * Therapist Agreement §7.4 — an admin withholds this session's payout while a
   * dispute is looked into. Excluded from every payout screen until released;
   * the history of holds is in admin_booking_actions.
   */
  payoutHoldReason: text("payout_hold_reason"),
  payoutHeldAt: timestamp("payout_held_at", { withTimezone: true }),
  /**
   * No FK on purpose: a second bookings → users path would make every
   * unhinted `users(...)` embed on bookings ambiguous to PostgREST.
   */
  payoutHeldBy: uuid("payout_held_by"),
  /**
   * Terms of Use §4 — the session length, snapshotted from the treatment type
   * at booking time (55 unless Heali approved another). Slot overlap checks,
   * the Google Calendar event and the add-to-calendar link all use it.
   */
  durationMinutes: integer("duration_minutes").notNull().default(55),
  /** Terms §11.1 — when the patient accepted a spa venue's own terms. */
  spaTermsAcceptedAt: timestamp("spa_terms_accepted_at", { withTimezone: true }),
  /**
   * Terms §4 / Privacy §22 — booked by the account holder (a parent/guardian)
   * for a minor. All four details are set together; see lib/bookings/minor.ts.
   */
  forMinor: boolean("for_minor").notNull().default(false),
  minorName: text("minor_name"),
  minorAge: integer("minor_age"),
  guardianName: text("guardian_name"),
  guardianConsentAt: timestamp("guardian_consent_at", { withTimezone: true }),
  /**
   * Terms §5.2 / Agreement §4.3 — the therapist didn't answer the request within
   * 24 hours, so it lapsed. The row is `canceled` and settled like a decline.
   */
  expiredAt: timestamp("expired_at", { withTimezone: true }),
  /** Terms §10.2 — the patient cancelled a confirmed session inside the last 24 hours. */
  lateCanceledAt: timestamp("late_canceled_at", { withTimezone: true }),
  /** Terms §10.4 / Agreement §8.3 — the therapist cancelled a confirmed session. Never payable. */
  practitionerCanceledAt: timestamp("practitioner_canceled_at", { withTimezone: true }),
  /**
   * Terms §6.2 / Agreement §7.2, §8.2 — what happened to a session the QR scan
   * didn't verify: 'attended' | 'no_show' | 'late_cancel'. Takes effect only
   * once an admin approves it (`outcomeReviewStatus`).
   */
  outcomeReport: text("outcome_report"),
  outcomeReportNote: text("outcome_report_note"),
  outcomeReportedAt: timestamp("outcome_reported_at", { withTimezone: true }),
  /** 'pending' | 'approved' | 'rejected' — set together with `outcomeReport`. */
  outcomeReviewStatus: text("outcome_review_status"),
  outcomeReviewedAt: timestamp("outcome_reviewed_at", { withTimezone: true }),
  /** No FK on purpose — see `payoutHeldBy`. */
  outcomeReviewedBy: uuid("outcome_reviewed_by"),
  /**
   * Wallet credit spent on this booking when it was made. `priceAtBooking` is
   * stored after credit, so this is what a cancellation gives back.
   */
  appliedCreditAmount: numeric("applied_credit_amount", { precision: 10, scale: 2 }),
  /**
   * Which credits paid for the booking — [{ amount, expiresAt }] — so a
   * cancellation returns each part with its original expiry (2026-10-20).
   */
  appliedCredits: jsonb("applied_credits"),
  /**
   * P64.1 — the package this session was paid from. The column has existed in
   * the database since packages shipped (scripts/apply-patient-packages.mjs);
   * it is declared here now. For a family member's booking (Terms §8.5) it is
   * the holder's package while `patientId` stays the member.
   */
  patientPackageId: uuid("patient_package_id").references(() => patientPackages.id, {
    onDelete: "set null",
  }),
});

/**
 * Audit trail for admin actions on a booking — cancelling it, or correcting its
 * payment status.
 *
 * Both are done by someone other than the booking's owner and both concern
 * money, so who did it and why has to survive. Append-only: a row per action.
 */
export const adminBookingActions = pgTable("admin_booking_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookingId: uuid("booking_id")
    .notNull()
    .references(() => bookings.id, { onDelete: "cascade" }),
  adminId: uuid("admin_id").references(() => users.id, { onDelete: "set null" }),
  /** 'cancel' | 'payment_status' */
  action: text("action").notNull(),
  fromValue: text("from_value"),
  toValue: text("to_value"),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Therapist Agreement §7.5 — a fixed amount a therapist owes Heali, deducted
 * from their next payout. Open until `appliedAt` (deducted, stamped with the
 * same instant as the sessions' `paid_out_at`) or `releasedAt` (withdrawn).
 * Never deleted. Service-role only.
 */
export const payoutAdjustments = pgTable("payout_adjustments", {
  id: uuid("id").primaryKey().defaultRandom(),
  practitionerId: uuid("practitioner_id")
    .notNull()
    .references(() => practitionerProfiles.id, { onDelete: "cascade" }),
  /** The deduction in shekels, always positive. */
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  appliedBy: uuid("applied_by").references(() => users.id, { onDelete: "set null" }),
  releasedAt: timestamp("released_at", { withTimezone: true }),
  releasedBy: uuid("released_by").references(() => users.id, { onDelete: "set null" }),
  releaseReason: text("release_reason"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
