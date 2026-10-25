import { pgTable, uuid, text, timestamp, index } from "drizzle-orm/pg-core";
import { users } from "./users";
import { practitionerProfiles } from "./practitioners";

/**
 * A screenshot of a recommendation a therapist received outside Heali —
 * client notes 2026-10-25. See db/migrations/2026-10-external-recommendations.sql,
 * which also adds the CHECK constraints, the ten-per-therapist trigger and RLS.
 *
 * Shown on the public profile only once approved, apart from Heali reviews;
 * never counted in the rating.
 */
export const practitionerExternalRecommendations = pgTable(
  "practitioner_external_recommendations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practitionerId: uuid("practitioner_id")
      .notNull()
      .references(() => practitionerProfiles.id, { onDelete: "cascade" }),
    /** Path in the private "external-recommendations" bucket, not a URL. */
    imagePath: text("image_path").notNull(),
    /** "pending" | "approved" | "rejected" (CHECK). */
    status: text("status").notNull().default("pending"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("practitioner_external_recommendations_practitioner_idx").on(
      t.practitionerId,
      t.status,
      t.createdAt.desc()
    ),
    index("practitioner_external_recommendations_status_created_idx").on(t.status, t.createdAt),
  ]
);
