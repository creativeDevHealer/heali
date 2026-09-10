import { pgTable, uuid, text, date, numeric, timestamp } from "drizzle-orm/pg-core";
import { users } from "./users";
import { practitionerProfiles } from "./practitioners";
import { treatmentDomains } from "./taxonomy";
import { bookingStatusEnum, paymentStatusEnum } from "./enums";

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
