import { pgTable, uuid, text, integer, numeric, timestamp, date, boolean } from "drizzle-orm/pg-core";

export const treatmentPackages = pgTable("treatment_packages", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description"),
  /** English name and description; null falls back to the Hebrew ones. */
  nameEn: text("name_en"),
  descriptionEn: text("description_en"),
  numTreatments: integer("num_treatments").notNull(),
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
  /** "purchase" | "gift" | "org" — where the package came from. */
  source: text("source").notNull(),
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
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
