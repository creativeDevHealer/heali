import {
  pgTable,
  uuid,
  text,
  boolean,
  doublePrecision,
  timestamp,
  unique,
  index,
} from "drizzle-orm/pg-core";
import { users } from "./users";
import { practitionerProfiles } from "./practitioners";
import { bookings } from "./bookings";

/**
 * Site features, 2026-10 — see db/migrations/2026-10-site.sql, which also adds
 * the CHECK constraints noted below. All three tables are service-role only.
 */

/**
 * Coordinates of a clinic address picked from Google Places — QA 2026-09-28 §4
 * (map view). Keyed by the exact string in practitioner_profiles.clinic_addresses;
 * a row whose address is no longer listed there is ignored.
 */
export const practitionerClinicLocations = pgTable(
  "practitioner_clinic_locations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practitionerId: uuid("practitioner_id")
      .notNull()
      .references(() => practitionerProfiles.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    city: text("city").notNull(),
    /** CHECK lat BETWEEN -90 AND 90. */
    lat: doublePrecision("lat").notNull(),
    /** CHECK lng BETWEEN -180 AND 180. */
    lng: doublePrecision("lng").notNull(),
    /** "places" — picked from Google Places at registration. */
    source: text("source").notNull().default("places"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.practitionerId, t.address)]
);

/**
 * Server-side Geocoding API results, so each city is looked up once — not per
 * search. `status` is "ok" | "zero_results" (CHECK); lat/lng are set when ok.
 */
export const geocodeCache = pgTable("geocode_cache", {
  /** Normalised lookup key, e.g. "city:תל אביב". */
  query: text("query").primaryKey(),
  status: text("status").notNull(),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  formattedAddress: text("formatted_address"),
  placeId: text("place_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A patient's testimonial about Heali, asked for at the end of the
 * post-treatment survey — client notes 2026-09-28 §3. Shown on the homepage
 * only once an admin approves it.
 */
export const siteTestimonials = pgTable(
  "site_testimonials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bookingId: uuid("booking_id")
      .unique()
      .references(() => bookings.id, { onDelete: "set null" }),
    /** 1–40 characters (CHECK). */
    displayName: text("display_name").notNull(),
    /** 10–600 characters (CHECK). */
    body: text("body").notNull(),
    locale: text("locale").notNull().default("he"),
    /** Must be true (CHECK) — nothing is stored without consent to publish. */
    consentToPublish: boolean("consent_to_publish").notNull(),
    consentedAt: timestamp("consented_at", { withTimezone: true }).notNull().defaultNow(),
    /** "pending" | "approved" | "rejected" (CHECK). */
    status: text("status").notNull().default("pending"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("site_testimonials_status_created_idx").on(t.status, t.createdAt.desc()),
    index("site_testimonials_user_idx").on(t.userId),
  ]
);
