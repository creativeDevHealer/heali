import { pgTable, uuid, text, boolean, timestamp } from "drizzle-orm/pg-core";
import { userRoleEnum } from "./enums";

export const users = pgTable("users", {
  id: uuid("id").primaryKey(), // matches auth.users.id
  email: text("email").notNull().unique(),
  fullName: text("full_name").notNull(),
  role: userRoleEnum("role").notNull(),
  onboardingCompleted: boolean("onboarding_completed").notNull().default(false),
  isBlocked: boolean("is_blocked").notNull().default(false),
  profilePhotoUrl: text("profile_photo_url"),
  /**
   * Preferred language — patient note P3 / therapist note T1.
   *
   * The UI reads a cookie, but email cannot: a job sending a reminder at 03:00
   * has no request behind it. Null means "never chose", which is Hebrew.
   * Constrained in the database to 'he' | 'en'.
   */
  locale: text("locale"),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  /**
   * Unsubscribed from marketing email — the lifecycle emails of client notes
   * 2026-10-04 (lib/inngest/lifecycle-emails.ts). Null means subscribed.
   * Booking, order and payment emails ignore it.
   * db/migrations/2026-10-lifecycle-emails.sql.
   */
  marketingEmailsOptedOutAt: timestamp("marketing_emails_opted_out_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
