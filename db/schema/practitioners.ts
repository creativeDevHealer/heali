import {
  pgTable,
  uuid,
  text,
  boolean,
  numeric,
  integer,
  timestamp,
  date,
  jsonb,
  unique,
} from "drizzle-orm/pg-core";
import { users } from "./users";
import { genderEnum, practitionerStatusEnum, pricingModelEnum } from "./enums";
import { treatmentDomains } from "./taxonomy";

export const practitionerProfiles = pgTable("practitioner_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  // Treatment domains and specialties stored as UUID arrays (join queries as needed)
  domainIds: uuid("domain_ids").array().notNull().default([]),
  specialtyIds: uuid("specialty_ids").array().notNull().default([]),
  pricingModel: pricingModelEnum("pricing_model").notNull().default("per_treatment"),
  price: numeric("price", { precision: 10, scale: 2 }).notNull().default("0"),
  languages: text("languages").array().notNull().default([]),
  bio: text("bio"),
  certificationDescription: text("certification_description"),
  phone: text("phone"),
  city: text("city"),
  clinicCities: text("clinic_cities").array().notNull().default([]),
  clinicAddresses: text("clinic_addresses").array().notNull().default([]),
  homeVisits: boolean("home_visits").notNull().default(false),
  area: text("area"),
  // Denormalized from users.full_name (kept in sync by a DB trigger) so public
  // reads don't need to join users — keeps practitioner emails out of anon reads.
  displayName: text("display_name"),
  /**
   * Patient notes #21 / #28 — admin-granted "Recommended Therapist" badge,
   * shown on the discovery card and at the top of the public profile.
   * Admin-initiated only: it does not go through the approval queue.
   */
  isRecommended: boolean("is_recommended").notNull().default(false),
  /** Admin requirements 2026-09 — the clinic has a protected space (מרחב מוגן). */
  hasProtectedSpace: boolean("has_protected_space").notNull().default(false),
  /** #15 — one toggle for the whole therapist, not per treatment type. */
  packageModelEnabled: boolean("package_model_enabled").notNull().default(false),
  /**
   * Therapist Agreement §3.1–3.2 — Heali approves each therapist for the
   * packages track, the private track, or both. `packageModelEnabled` above is
   * the therapist's request; they are on the packages track only when both are
   * true. See lib/tracks.ts.
   */
  packageTrackApproved: boolean("package_track_approved").notNull().default(false),
  privateTrackApproved: boolean("private_track_approved").notNull().default(true),
  /**
   * Client notes 2026-10-25 — the packages-track request names WHICH packages
   * (treatment_packages ids) the therapist wants to join, and Heali's approval
   * or invite records the ones it approved (admin-only, trigger-guarded).
   * Cleared with the switch. db/migrations/2026-10-package-track-request.sql.
   */
  requestedPackageIds: uuid("requested_package_ids").array().notNull().default([]),
  approvedPackageIds: uuid("approved_package_ids").array().notNull().default([]),
  /**
   * Terms §11.1 — admin marks a venue as a spa and enters its own terms, which
   * the patient must accept when booking there. `spaTermsEn` is optional; the
   * Hebrew text is shown when it's empty.
   */
  isSpa: boolean("is_spa").notNull().default(false),
  spaTerms: text("spa_terms"),
  spaTermsEn: text("spa_terms_en"),
  /**
   * The discovery gender filter and PRD §8.1 matching. Written at
   * registration and by the admin import; older therapists were backfilled
   * from their sign-up metadata (db/migrations/2026-10-discovery.sql).
   */
  gender: genderEnum("gender"),
  profilePhotoUrl: text("profile_photo_url"),
  qrCodeUrl: text("qr_code_url"),
  verificationStatus: practitionerStatusEnum("verification_status").notNull().default("draft"),
  rejectionReason: text("rejection_reason"),
  isPubliclyVisible: boolean("is_publicly_visible").notNull().default(false),
  /**
   * Agreement §18.2 — suspended by admin: hidden and closed to new bookings,
   * but able to log in. A trigger keeps a suspended profile unpublished and
   * the columns admin-only (db/migrations/2026-10-content.sql).
   */
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  suspensionReason: text("suspension_reason"),
  averageRating: numeric("average_rating", { precision: 3, scale: 2 }).default("0"),
  totalReviews: integer("total_reviews").notNull().default(0),
  agreementSignedAt: timestamp("agreement_signed_at", { withTimezone: true }),
  /**
   * PRD §7.2 — when the profile was last submitted for approval. The admin
   * reminder measures "waiting since" from here rather than `updatedAt`, which
   * moves with every edit. db/migrations/2026-10-practitioner.sql.
   */
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  onboardingStep: integer("onboarding_step").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Bank details for payouts — isolated in an admin/service-role-only table so
// they are NOT exposed via the public practitioner_profiles read policy.
export const practitionerBankDetails = pgTable("practitioner_bank_details", {
  practitionerId: uuid("practitioner_id")
    .primaryKey()
    .references(() => practitionerProfiles.id, { onDelete: "cascade" }),
  bankName: text("bank_name"),
  bankAccountNumber: text("bank_account_number"),
  bankBranchNumber: text("bank_branch_number"),
  bankNumber: text("bank_number"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// One row per uploaded client invoice during onboarding step 5. Five rows
// (slot_index 0-4) are required to advance.
export const practitionerClientInvoices = pgTable("practitioner_client_invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  practitionerId: uuid("practitioner_id").notNull().references(() => practitionerProfiles.id, { onDelete: "cascade" }),
  slotIndex: integer("slot_index").notNull(),
  fileUrl: text("file_url").notNull(),
  fileName: text("file_name").notNull(),
  clientName: text("client_name").notNull(),
  clientPhone: text("client_phone").notNull(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
});

// One row per uploaded client reference/testimonial during onboarding step 6.
// Five rows (slot_index 0-4) are required to advance.
export const practitionerClientReferences = pgTable("practitioner_client_references", {
  id: uuid("id").primaryKey().defaultRandom(),
  practitionerId: uuid("practitioner_id").notNull().references(() => practitionerProfiles.id, { onDelete: "cascade" }),
  slotIndex: integer("slot_index").notNull(),
  fileUrl: text("file_url").notNull(),
  fileName: text("file_name").notNull(),
  clientName: text("client_name").notNull(),
  clientPhone: text("client_phone").notNull(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
});

export const practitionerDocuments = pgTable("practitioner_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  practitionerId: uuid("practitioner_id").notNull().references(() => practitionerProfiles.id, { onDelete: "cascade" }),
  fileUrl: text("file_url").notNull(),
  fileName: text("file_name").notNull(),
  fileType: text("file_type").notNull(), // pdf, jpg, png
  isApproved: boolean("is_approved"),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
});

export const practitionerAvailability = pgTable(
  "practitioner_availability",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practitionerId: uuid("practitioner_id").notNull().references(() => practitionerProfiles.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(), // 0=Sunday, 1=Monday ... 6=Saturday
    startTime: text("start_time").notNull(), // "HH:MM"
    endTime: text("end_time").notNull(), // "HH:MM"
  },
  // No two slots on the same weekday can start at the same time for one
  // practitioner — prevents accidental duplicate inserts when the UI
  // double-fires saveAvailabilitySlot.
  (t) => [unique().on(t.practitionerId, t.weekday, t.startTime)]
);

/**
 * Hours on one calendar date, on top of the weekly hours — client notes
 * 2026-10-25 (a therapist marks days "only this week" or "every week").
 * Wall-clock date + "HH:MM" like practitioner_availability; slot generation
 * merges the two, and blocks still win. Created by
 * db/migrations/2026-10-date-availability.sql.
 */
export const practitionerDateAvailability = pgTable(
  "practitioner_date_availability",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practitionerId: uuid("practitioner_id").notNull().references(() => practitionerProfiles.id, { onDelete: "cascade" }),
    date: date("date").notNull(), // "YYYY-MM-DD"
    startTime: text("start_time").notNull(), // "HH:MM"
    endTime: text("end_time").notNull(), // "HH:MM", exclusive
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("practitioner_date_availability_unique_slot").on(t.practitionerId, t.date, t.startTime),
  ]
);

export const availabilityBlocks = pgTable(
  "availability_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practitionerId: uuid("practitioner_id").notNull().references(() => practitionerProfiles.id, { onDelete: "cascade" }),
    blockedDate: text("blocked_date").notNull(), // "YYYY-MM-DD"
  },
  (t) => [unique().on(t.practitionerId, t.blockedDate)]
);

/**
 * One priced offering by a practitioner — therapist notes #12–#23.
 *
 * Replaces the single `price` + `domain_ids[]` on practitioner_profiles. Each
 * block is approved independently (#23), so a therapist can be live with one
 * treatment type while a newly-added one waits on admin.
 *
 * `domain_id` is null exactly when the therapist typed a type that isn't in the
 * taxonomy yet (#16) — `custom_domain_name` holds it until admin promotes it.
 * The CHECK constraint keeps at least one of the two populated.
 */
export const practitionerTreatmentTypes = pgTable("practitioner_treatment_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  practitionerId: uuid("practitioner_id")
    .notNull()
    .references(() => practitionerProfiles.id, { onDelete: "cascade" }),
  domainId: uuid("domain_id").references(() => treatmentDomains.id, { onDelete: "set null" }),
  customDomainName: text("custom_domain_name"),
  specialtyIds: uuid("specialty_ids").array().notNull().default([]),
  customSpecialtyNames: text("custom_specialty_names").array().notNull().default([]),
  price: numeric("price", { precision: 10, scale: 2 }).notNull().default("0"),
  certificateUrl: text("certificate_url"),
  /** #20 — up to 5 consecutive client invoices backing the stated price. */
  invoiceUrls: text("invoice_urls").array().notNull().default([]),
  /** "approved" | "pending" — #23: nothing is public until admin approves. */
  status: text("status").notNull().default("pending"),
  /**
   * Terms §4 / Agreement §9.2 — session length. 55 unless Heali approves
   * another, which it does as part of approving the block.
   */
  durationMinutes: integer("duration_minutes").notNull().default(55),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Admin-editable platform values — therapist note #42 (the package payout is
 * read-only to therapists but admin can change it).
 */
export const platformSettings = pgTable("platform_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
