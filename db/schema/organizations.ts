import {
  pgTable,
  uuid,
  text,
  integer,
  numeric,
  boolean,
  date,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { users } from "./users";
import { credits } from "./social";
import { treatmentPackages } from "./packages";

/**
 * B2B — organisations buying wellness benefits for their staff.
 *
 * An org is a third account type alongside patient and therapist, but it is
 * NOT a `users.role`: access is granted through `orgMembers`, so the same
 * person can be an HR manager and a Heali patient without the two colliding.
 */
export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  legalName: text("legal_name").notNull(),
  /** ח"פ — company registration number. */
  companyId: text("company_id").notNull(),
  tradeName: text("trade_name"),
  industry: text("industry"),
  employeeCount: integer("employee_count"),
  contactEmail: text("contact_email").notNull(),
  /** Saved card used for retainer charges (#46). Token only, never a PAN. */
  savedCardToken: text("saved_card_token"),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Team access — notes #49–#53.
 *
 * Every member has identical, full access; there are deliberately no roles.
 * `isOwner` exists only so the account can't be left with nobody in it: the
 * owner row can't be removed by other members.
 */
export const orgMembers = pgTable(
  "org_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    /** Null until the invitee accepts and a users row exists. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    isOwner: boolean("is_owner").notNull().default(false),
    inviteToken: uuid("invite_token").notNull().defaultRandom(),
    invitedAt: timestamp("invited_at", { withTimezone: true }).notNull().defaultNow(),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
  },
  (t) => [unique().on(t.orgId, t.email)]
);

/**
 * Employee roster — notes #25–#28. Deduplicated by email, which the spec
 * names as the unique identifier across both upload paths.
 */
export const orgEmployees = pgTable(
  "org_employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    fullName: text("full_name").notNull(),
    email: text("email").notNull(),
    department: text("department"),
    /** Optional (#26.1) — employees without one are excluded from the birthday filter. */
    dateOfBirth: date("date_of_birth"),
    startDate: date("start_date"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.orgId, t.email)]
);

/** One-time gift send — notes #54–#70. */
export const orgGiftSends = pgTable("org_gift_sends", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  packageId: uuid("package_id").references(() => treatmentPackages.id, { onDelete: "set null" }),
  /** Snapshot of the package name at send time, so history survives renames. */
  packageLabel: text("package_label").notNull(),
  /**
   * Which gift package this was ("all" | "birth" | …), keyed to the settings in
   * lib/settings/b2b.ts. The label above is the record; this is what lets the
   * scheduled dispatcher name the package in the recipient's own language days
   * later. Null on sends made before the column existed.
   */
  packageKey: text("package_key"),
  amountPerEmployee: numeric("amount_per_employee", { precision: 10, scale: 2 }).notNull(),
  recipientCount: integer("recipient_count").notNull(),
  totalAmount: numeric("total_amount", { precision: 10, scale: 2 }).notNull(),
  /** Null means "send immediately"; a date defers it (#66). */
  sendOn: date("send_on"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  paymentStatus: text("payment_status").notNull().default("pending"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One row per employee in a send. `claimToken` is what the gift email links
 * to — single-use, and becomes a wallet credit once claimed (#71–#73.1).
 */
export const orgGiftRecipients = pgTable(
  "org_gift_recipients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    giftSendId: uuid("gift_send_id").notNull().references(() => orgGiftSends.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").references(() => orgEmployees.id, { onDelete: "set null" }),
    fullName: text("full_name").notNull(),
    email: text("email").notNull(),
    claimToken: uuid("claim_token").notNull().defaultRandom(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    claimedBy: uuid("claimed_by").references(() => users.id, { onDelete: "set null" }),
    creditId: uuid("credit_id").references(() => credits.id, { onDelete: "set null" }),
  },
  (t) => [unique().on(t.giftSendId, t.email)]
);

/**
 * Monthly retainer plan — notes #36–#48.
 *
 * `startDate` is constrained to the 1st of a month at the DB level. That's what
 * makes "every edit takes effect next cycle" unambiguous: the whole org has one
 * billing boundary rather than one per plan (#42).
 */
export const orgRetainerPlans = pgTable("org_retainer_plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  amountPerEmployee: numeric("amount_per_employee", { precision: 10, scale: 2 }).notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Plan membership. Removal is a timestamp rather than a delete: credit already
 * loaded stays the employee's (#44), and billing history needs the record.
 */
export const orgRetainerMembers = pgTable(
  "org_retainer_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planId: uuid("plan_id").notNull().references(() => orgRetainerPlans.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").notNull().references(() => orgEmployees.id, { onDelete: "cascade" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [unique().on(t.planId, t.employeeId)]
);

/** One row per monthly charge — supports failed-payment recovery (#79). */
export const orgRetainerCharges = pgTable(
  "org_retainer_charges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planId: uuid("plan_id").notNull().references(() => orgRetainerPlans.id, { onDelete: "cascade" }),
    billingMonth: date("billing_month").notNull(),
    memberCount: integer("member_count").notNull(),
    amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
    status: text("status").notNull().default("pending"),
    failureReason: text("failure_reason"),
    chargedAt: timestamp("charged_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.planId, t.billingMonth)]
);

/**
 * "Book an intro meeting" requests from the business landing page (client
 * notes 2026-10-19). Also sent to the CRM; read by /admin/b2b-analytics.
 * Created by db/migrations/2026-10-business-meetings.sql.
 */
export const businessMeetingRequests = pgTable("business_meeting_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  fullName: text("full_name").notNull(),
  companyName: text("company_name").notNull(),
  email: text("email").notNull(),
  phone: text("phone").notNull(),
  /** "1-50" | "51-200" | "201-1000" | "1000+" */
  teamSize: text("team_size").notNull(),
  message: text("message"),
  locale: text("locale").notNull().default("he"),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
