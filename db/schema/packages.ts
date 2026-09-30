import { pgTable, uuid, text, integer, numeric, timestamp, date, boolean, jsonb } from "drizzle-orm/pg-core";
import { refundRequestStatusEnum } from "./enums";

export const treatmentPackages = pgTable("treatment_packages", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description"),
  /** English name and description; null falls back to the Hebrew ones. */
  nameEn: text("name_en"),
  descriptionEn: text("description_en"),
  /**
   * The package's headline size. Since the client notes of 2026-09-28 the buyer
   * chooses the count, and the admin form keeps this equal to `minSessions`.
   */
  numTreatments: integer("num_treatments").notNull(),
  /**
   * The fewest sessions a buyer may choose — client notes 2026-09-28 §2. The
   * buyer picks any count from here up and pays count × price_per_treatment.
   * (Reverses 2026-09-14's "no minimum, the buyer doesn't choose".)
   */
  minSessions: integer("min_sessions").notNull().default(1),
  pricePerTreatment: numeric("price_per_treatment", { precision: 10, scale: 2 }).notNull(),
  // T78 — the treatment types a package unlocks. A patient who buys it can
  // only book within these; empty means every type.
  domainIds: uuid("domain_ids").array().notNull().default([]),
  /** Optional narrower limit to specific specialties; empty means any. */
  specialtyIds: uuid("specialty_ids").array().notNull().default([]),
  /**
   * A "customer chooses" package (the Starter package): the buyer picks the
   * field at checkout — Heali All, a treatment type or a specialty — and the
   * purchase is limited to it. The limits above are then left empty.
   */
  buyerChoosesScope: boolean("buyer_chooses_scope").notNull().default(false),
  backgroundImageUrl: text("background_image_url"),
  gradientTheme: text("gradient_theme").notNull().default("teal"), // teal | green | purple | orange
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A package a patient owns — patient notes #55/#56, #60.1, #64.1.
 *
 * The treatments half of the wallet. `remaining_sessions` is the balance the
 * wallet shows and the booking flow decrements; the money half lives in
 * `credits` and the two never merge (#55: open credit and restricted package
 * credit keep their own restrictions).
 *
 * `package_name`, `domain_ids` and `price_per_session` are snapshots taken at
 * purchase, not joins onto the catalogue: renaming or repricing a package in
 * admin must not change what someone already holds.
 *
 * `domain_ids` empty = Type 1 "Heali All", bookable against anything. Non-empty
 * = Type 2, restricted to those treatment types at checkout (#64.1).
 */
export const patientPackages = pgTable("patient_packages", {
  id: uuid("id").primaryKey().defaultRandom(),
  patientId: uuid("patient_id").notNull(),
  /** Null once the catalogue row is deleted; the snapshot below still stands. */
  packageId: uuid("package_id"),
  packageName: text("package_name").notNull(),
  domainIds: uuid("domain_ids").array().notNull().default([]),
  specialtyIds: uuid("specialty_ids").array().notNull().default([]),
  totalSessions: integer("total_sessions").notNull(),
  remainingSessions: integer("remaining_sessions").notNull(),
  pricePerSession: numeric("price_per_session", { precision: 10, scale: 2 }).notNull(),
  /** "self" | "gift" | "conversion" | "org" — where the package came from. */
  source: text("source").notNull(),
  /**
   * What the buyer paid (count × price). Null on rows bought before 2026-10,
   * read as total_sessions × price_per_session. A gift's money is on the gift.
   */
  amountPaid: numeric("amount_paid", { precision: 10, scale: 2 }),
  /** The CardCom transaction a refund reverses; null = refunded by hand. */
  paymentTransactionId: text("payment_transaction_id"),
  /** Cancelled and refunded (Terms §9) — remaining_sessions is 0 from then on. */
  canceledAt: timestamp("canceled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A package bought for someone else — patient note #63.
 *
 * Holds the recipient details and the one-time `claim_token` that turns into a
 * `patient_packages` row when they accept. `send_on` supports scheduling; the
 * dispatcher sets `sent_at`.
 */
export const packageGifts = pgTable("package_gifts", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Null for a guest gift — gifting doesn't require an account. */
  buyerId: uuid("buyer_id"),
  /** Set for a guest gift, which has no users row to read them from. */
  buyerName: text("buyer_name"),
  buyerEmail: text("buyer_email"),
  packageId: uuid("package_id"),
  packageName: text("package_name").notNull(),
  domainIds: uuid("domain_ids").array().notNull().default([]),
  specialtyIds: uuid("specialty_ids").array().notNull().default([]),
  sessions: integer("sessions").notNull(),
  pricePerSession: numeric("price_per_session", { precision: 10, scale: 2 }).notNull(),
  recipientName: text("recipient_name").notNull(),
  /** "email" | "sms" */
  deliveryMethod: text("delivery_method").notNull(),
  recipientContact: text("recipient_contact").notNull(),
  sendOn: date("send_on"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  personalMessage: text("personal_message"),
  claimToken: uuid("claim_token").notNull(),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  claimedBy: uuid("claimed_by"),
  /** Set once claimed, pointing at the row it created. */
  patientPackageId: uuid("patient_package_id"),
  /** What the buyer paid; null on gifts bought before 2026-10 (sessions × price). */
  amountPaid: numeric("amount_paid", { precision: 10, scale: 2 }),
  paymentTransactionId: text("payment_transaction_id"),
  /** An unclaimed gift the buyer cancelled — its claim link stops working. */
  canceledAt: timestamp("canceled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Package conversion — client notes 2026-09-28 §3.
 *
 * The sessions left in one package, turned into another catalogue package at
 * equal value: value = sessions_from × the old price per session, sessions_to
 * = floor(value / the new price), and the remainder is wallet credit. The old
 * package drops to 0 and stays for history; the new one is a patient_packages
 * row with source "conversion".
 */
export const packageConversions = pgTable("package_conversions", {
  id: uuid("id").primaryKey().defaultRandom(),
  patientId: uuid("patient_id").notNull(),
  fromPackageId: uuid("from_package_id"),
  toPackageId: uuid("to_package_id"),
  sessionsFrom: integer("sessions_from").notNull(),
  value: numeric("value", { precision: 10, scale: 2 }).notNull(),
  sessionsTo: integer("sessions_to").notNull(),
  creditAmount: numeric("credit_amount", { precision: 10, scale: 2 }).notNull().default("0"),
  creditId: uuid("credit_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Family members a holder authorised to use a package — Terms §8.5, Privacy
 * §2.2 and §17.
 *
 * Matched by address: whoever signs in with `member_email` sees the package and
 * can book with it; the session comes out of the holder's package while the
 * booking stays in the member's name. A revoked row is kept for history.
 */
export const packageFamilyMembers = pgTable("package_family_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  patientPackageId: uuid("patient_package_id").notNull(),
  holderId: uuid("holder_id").notNull(),
  memberName: text("member_name").notNull(),
  /** Lowercase. */
  memberEmail: text("member_email").notNull(),
  /** The holder's declaration that they may share these details (Privacy §17.1). */
  consentConfirmedAt: timestamp("consent_confirmed_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A request to cancel a package and refund it — Terms §8.6 and §9.
 *
 * Made by the buyer or a gift recipient within 14 days of the purchase, and
 * decided by an admin on /admin/refund-requests. The refund is what was paid,
 * less each session used at max(₪350, its regular price), less the
 * `package_cancellation_fee` setting — and it goes back to the original payer.
 */
export const packageCancellationRequests = pgTable("package_cancellation_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Null only for a gift nobody has claimed yet. */
  patientPackageId: uuid("patient_package_id"),
  packageGiftId: uuid("package_gift_id"),
  requestedBy: uuid("requested_by"),
  payerId: uuid("payer_id"),
  payerName: text("payer_name"),
  payerEmail: text("payer_email"),
  packageName: text("package_name").notNull(),
  purchasedAt: timestamp("purchased_at", { withTimezone: true }).notNull(),
  amountPaid: numeric("amount_paid", { precision: 10, scale: 2 }).notNull(),
  usedSessions: integer("used_sessions").notNull().default(0),
  usedValue: numeric("used_value", { precision: 10, scale: 2 }).notNull().default("0"),
  cancellationFee: numeric("cancellation_fee", { precision: 10, scale: 2 }).notNull().default("0"),
  refundAmount: numeric("refund_amount", { precision: 10, scale: 2 }).notNull(),
  /** Sessions still in the package when it was cancelled (set on approval). */
  sessionsCanceled: integer("sessions_canceled"),
  reason: text("reason"),
  status: refundRequestStatusEnum("status").notNull().default("pending"),
  /** "cardcom" | "manual" */
  refundMethod: text("refund_method"),
  refundTransactionId: text("refund_transaction_id"),
  refundedAt: timestamp("refunded_at", { withTimezone: true }),
  adminNotes: text("admin_notes"),
  resolvedByAdminId: uuid("resolved_by_admin_id"),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A package or gift purchase waiting on CardCom (client notes 2026-09-17).
 * The patient_packages / package_gifts row is created only once the charge is
 * confirmed; see lib/payments/package-payments.ts. Service-role only.
 */
export const packageCheckouts = pgTable("package_checkouts", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** "self" | "gift" */
  kind: text("kind").notNull(),
  buyerId: uuid("buyer_id"),
  payload: jsonb("payload").notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  /** "pending" | "paid" | "failed" */
  status: text("status").notNull().default("pending"),
  lowProfileId: text("low_profile_id"),
  paymentTransactionId: text("payment_transaction_id"),
  /** The patient_packages or package_gifts row created once paid. */
  resultId: uuid("result_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
