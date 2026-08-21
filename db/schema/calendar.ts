import {
  pgTable,
  uuid,
  text,
  date,
  boolean,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { practitionerProfiles } from "./practitioners";

/**
 * A therapist's linked Google Calendar — therapist note #35.
 *
 * Holds OAuth tokens, so nothing but the service role ever reads this table
 * (see the migration: RLS on, no policies).
 */
export const practitionerCalendarConnections = pgTable(
  "practitioner_calendar_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practitionerId: uuid("practitioner_id")
      .notNull()
      .unique()
      .references(() => practitionerProfiles.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("google"),
    /** Shown back to the therapist so they know which account is linked. */
    accountEmail: text("account_email"),
    accessToken: text("access_token").notNull(),
    refreshToken: text("refresh_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    /** Empty means the account's primary calendar. */
    calendarIds: text("calendar_ids").array().notNull().default([]),
    syncEnabled: boolean("sync_enabled").notNull().default(true),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    /** Surfaced in the UI — a revoked grant must not read as "always free". */
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  }
);

/**
 * Times the therapist is busy according to their own calendar — note #35.
 *
 * Wall-clock local date and HH:MM, matching `practitioner_availability` and
 * `bookings.scheduled_time`, so the booking page compares like with like. The
 * UTC → Israel-local conversion happens once, during sync.
 */
export const practitionerBusyWindows = pgTable(
  "practitioner_busy_windows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practitionerId: uuid("practitioner_id")
      .notNull()
      .references(() => practitionerProfiles.id, { onDelete: "cascade" }),
    source: text("source").notNull().default("google"),
    busyDate: date("busy_date").notNull(),
    startTime: text("start_time").notNull(),
    /** Exclusive — a window ending 10:00 leaves the 10:00 slot bookable. */
    endTime: text("end_time").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("practitioner_busy_windows_lookup_idx").on(t.practitionerId, t.busyDate)]
);
