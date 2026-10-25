import { pgTable, uuid, text, jsonb, timestamp, primaryKey, index } from "drizzle-orm/pg-core";
import { users } from "./users";
import { newsletterSignups } from "./content";

/**
 * Admin newsletters — db/migrations/2026-10-admin-email.sql, and the audiences
 * of client notes 2026-10-25 in db/migrations/2026-10-admin-email-audiences.sql,
 * which also add the CHECK constraints noted below. All three tables are
 * service-role only (RLS on, anon/authenticated revoked); the admin screen is
 * app/(admin)/admin/email and the sender lib/inngest/admin-newsletters.ts.
 */

export const adminEmailCampaigns = pgTable("admin_email_campaigns", {
  id: uuid("id").primaryKey().defaultRandom(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  /** CHECK 'all' | 'he' | 'en' — the recipients' language. */
  localeFilter: text("locale_filter").notNull().default("all"),
  /** CHECK 'subscribers' | 'patients' | 'practitioners'. */
  audience: text("audience").notNull().default("subscribers"),
  /** The filters chosen for the audience — lib/email/newsletter-audiences.ts. */
  audienceFilter: jsonb("audience_filter").notNull().default({}),
  /** CHECK 'queued' | 'sending' | 'completed' | 'partial'. */
  status: text("status").notNull().default("queued"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

/** A newsletter subscriber a campaign goes to. */
export const adminEmailCampaignRecipients = pgTable(
  "admin_email_campaign_recipients",
  {
    campaignId: uuid("campaign_id").notNull().references(() => adminEmailCampaigns.id, { onDelete: "cascade" }),
    signupId: uuid("signup_id").notNull().references(() => newsletterSignups.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    locale: text("locale").notNull(),
    /** CHECK 'pending' | 'processing' | 'sent' | 'failed' | 'skipped'. */
    status: text("status").notNull().default("pending"),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.signupId] }),
    index("admin_email_campaign_recipients_pending_idx").on(t.campaignId, t.status),
  ]
);

/** A patient or therapist account a campaign goes to — client notes 2026-10-25. */
export const adminEmailCampaignUserRecipients = pgTable(
  "admin_email_campaign_user_recipients",
  {
    campaignId: uuid("campaign_id").notNull().references(() => adminEmailCampaigns.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    locale: text("locale").notNull(),
    /** CHECK 'pending' | 'processing' | 'sent' | 'failed' | 'skipped'. */
    status: text("status").notNull().default("pending"),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.userId] }),
    index("admin_email_campaign_user_recipients_pending_idx").on(t.campaignId, t.status),
  ]
);
