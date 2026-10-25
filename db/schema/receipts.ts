import { pgTable, uuid, text, numeric, date, timestamp, unique } from "drizzle-orm/pg-core";
import { users } from "./users";
import { practitionerProfiles } from "./practitioners";

/**
 * The therapist's own receipt (קבלה) or tax invoice (חשבונית מס) for a billing
 * month — client notes 2026-10-25. Heali pays "שוטף +40" against it (Therapist
 * Agreement §5.2 / §6.3). One per therapist per month; a re-upload after a
 * rejection replaces it. See db/migrations/2026-10-practitioner-receipts.sql,
 * which also adds the CHECK constraints noted below. Service-role only.
 */
export const practitionerReceipts = pgTable(
  "practitioner_receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practitionerId: uuid("practitioner_id")
      .notNull()
      .references(() => practitionerProfiles.id, { onDelete: "cascade" }),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    /** Path in the private `client-documents` bucket — never a public URL. */
    filePath: text("file_path").notNull(),
    fileName: text("file_name"),
    /** The total on the document as the therapist typed it (CHECK >= 0). */
    amount: numeric("amount", { precision: 10, scale: 2 }),
    /** submitted | approved | rejected | paid (CHECK). */
    status: text("status").notNull().default("submitted"),
    rejectionReason: text("rejection_reason"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("practitioner_receipts_period").on(t.practitionerId, t.periodStart)]
);
