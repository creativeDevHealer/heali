import { pgTable, uuid, text, integer, boolean, timestamp } from "drizzle-orm/pg-core";
import { bookings } from "./bookings";
import { reviewStatusEnum } from "./enums";

export const reviews = pgTable("reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookingId: uuid("booking_id").notNull().unique().references(() => bookings.id, { onDelete: "cascade" }),
  rating: integer("rating").notNull(), // 1-5
  comment: text("comment"),
  isAnonymous: boolean("is_anonymous").notNull().default(false),
  // Patient notes #58 step 2 — "How was your experience with Heali?".
  // Stored alongside the therapist review but kept separate from it: this is
  // feedback about the platform and is visible to admin only, never on the
  // practitioner's public profile or in their rating average.
  healiRating: integer("heali_rating"),
  healiComment: text("heali_comment"),
  reviewerFirstName: text("reviewer_first_name"),
  status: reviewStatusEnum("status").notNull().default("submitted"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
