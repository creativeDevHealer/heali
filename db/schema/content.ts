import { pgTable, uuid, text, jsonb, timestamp, index } from "drizzle-orm/pg-core";
import { users } from "./users";

/**
 * Content and moderation, 2026-10 — see db/migrations/2026-10-content.sql,
 * which also adds the CHECK constraints noted below. Both tables are
 * service-role only (RLS on, anon/authenticated revoked).
 */

/**
 * Figma §6.9 — the homepage newsletter form. One row per address, stored
 * lowercased (CHECK) so the unique key dedupes; also sent to the CRM.
 */
export const newsletterSignups = pgTable("newsletter_signups", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  locale: text("locale").notNull().default("he"),
  source: text("source").notNull().default("homepage"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Append-only record of admin moderation — therapists, articles, reviews.
 * `entityId` has no foreign key on purpose: the record of a deletion outlives
 * the deleted row, and `details` carries what's needed to read it.
 */
export const adminAuditLog = pgTable(
  "admin_audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    adminId: uuid("admin_id").references(() => users.id, { onDelete: "set null" }),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    action: text("action").notNull(),
    details: jsonb("details").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("admin_audit_log_entity_idx").on(t.entityType, t.entityId, t.createdAt.desc())]
);
