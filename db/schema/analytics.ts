import { pgTable, uuid, text, date, timestamp, unique, index } from "drizzle-orm/pg-core";
import { users } from "./users";

/**
 * One row per browser per day — therapist note #81's daily visit metric.
 *
 * Deliberately not a pageview log: the dashboard wants *unique daily visitors*
 * split by therapists vs patients, so the uniqueness is enforced by the
 * (visitor_id, visited_on) constraint rather than computed at read time.
 *
 * `audience` starts as "guest" for signed-out traffic and is upgraded in place
 * if the same browser signs in later the same day.
 */
export const siteVisits = pgTable(
  "site_visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Opaque first-party cookie value — never a user id. */
    visitorId: text("visitor_id").notNull(),
    visitedOn: date("visited_on").notNull(),
    /** "practitioner" | "patient" | "guest" — admins are not recorded. */
    audience: text("audience").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.visitorId, t.visitedOn),
    index("site_visits_day_audience_idx").on(t.visitedOn, t.audience),
  ]
);
