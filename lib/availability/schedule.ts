import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingTableError } from "@/lib/supabase/schema-errors";
import { appNow } from "./app-time";
import { sessionMinutes } from "./duration";
import {
  mergeRanges,
  rangesOverlap,
  sessionStarts,
  toMinutes,
  toTime,
  type MinuteRange,
} from "./slots";

/**
 * A therapist's bookable time on one date, with real session lengths — client
 * Terms of Use §4 (16.09.2026).
 *
 * The booking page used to filter slots in the browser-facing action while
 * createBooking only checked that nobody held the exact same start time, so a
 * crafted request could book outside working hours, on a blocked day, or on
 * top of a longer session that started earlier. Both now go through here: the
 * page asks for the free starts, and createBooking asks whether the one it was
 * sent is still among them.
 *
 * Reads use the service-role client so the answer never depends on what RLS
 * happens to let the caller see. Only start times leave this module.
 */

/** Statuses that hold a therapist's time. */
export const ACTIVE_BOOKING_STATUSES = [
  "requested",
  "pending_practitioner_approval",
  "confirmed",
] as const;

/** Why a start time can't be booked. */
export type SlotProblem =
  | "invalid"
  | "past"
  | "blocked"
  | "outside_hours"
  | "busy"
  | "overlap"
  /** The day couldn't be read in full, so it isn't offered as free. */
  | "unverified";

interface DaySchedule {
  /**
   * Weekly availability for that weekday plus any hours opened for this exact
   * date (client notes 2026-10-25), overlapping and adjacent rows merged.
   */
  windows: MinuteRange[];
  /** The therapist blocked the whole date. */
  blocked: boolean;
  /** Busy time mirrored from their Google Calendar (#35). */
  busy: MinuteRange[];
  /** Other active bookings, each as long as its own snapshot says. */
  booked: MinuteRange[];
}

export interface SlotQueryOptions {
  /** A booking being moved — its current time mustn't count against itself. */
  excludeBookingId?: string | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function isValidDate(date: string): boolean {
  if (!DATE_RE.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

/** Weekday (0 = Sunday) of a calendar date, independent of the server's zone. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

function bookingRange(row: { scheduled_time: string; duration_minutes?: unknown }): MinuteRange {
  const start = toMinutes(row.scheduled_time);
  return { start, end: start + sessionMinutes(row.duration_minutes) };
}

function isPast(date: string, start: number): boolean {
  const now = appNow();
  return date < now.date || (date === now.date && start <= now.minutes);
}

async function loadDaySchedule(
  practitionerId: string,
  date: string,
  { excludeBookingId }: SlotQueryOptions
): Promise<DaySchedule | null> {
  const admin = createAdminClient();

  let bookingsQuery = admin
    .from("bookings")
    .select("id, scheduled_time, duration_minutes")
    .eq("practitioner_id", practitionerId)
    .eq("scheduled_date", date)
    .in("status", [...ACTIVE_BOOKING_STATUSES]);
  if (excludeBookingId) bookingsQuery = bookingsQuery.neq("id", excludeBookingId);

  const [weekly, dated, blocks, busy, bookings] = await Promise.all([
    admin
      .from("practitioner_availability")
      .select("start_time, end_time")
      .eq("practitioner_id", practitionerId)
      .eq("weekday", weekdayOf(date)),
    // Client notes 2026-10-25 — hours the therapist opened on this date only.
    admin
      .from("practitioner_date_availability")
      .select("start_time, end_time")
      .eq("practitioner_id", practitionerId)
      .eq("date", date),
    admin
      .from("availability_blocks")
      .select("id")
      .eq("practitioner_id", practitionerId)
      .eq("blocked_date", date)
      .limit(1),
    admin
      .from("practitioner_busy_windows")
      .select("start_time, end_time")
      .eq("practitioner_id", practitionerId)
      .eq("busy_date", date),
    bookingsQuery,
  ]);

  // Before 2026-10-date-availability.sql has run the table doesn't exist, so
  // the day just has no date-specific hours — the weekly-only behaviour. Any
  // other failure reading it counts like every other source below.
  const datedMissing = isMissingTableError(dated.error);

  // Fail closed: a day we couldn't read in full must not be offered as free.
  const failed =
    weekly.error ??
    (datedMissing ? null : dated.error) ??
    blocks.error ??
    busy.error ??
    bookings.error;
  if (failed) {
    console.error("[availability] loading the day failed:", failed);
    return null;
  }

  const toRange = (r: { start_time: string; end_time: string }) => ({
    start: toMinutes(r.start_time),
    end: toMinutes(r.end_time),
  });

  return {
    windows: mergeRanges([
      ...(weekly.data ?? []).map(toRange),
      ...(datedMissing ? [] : (dated.data ?? []).map(toRange)),
    ]),
    blocked: (blocks.data ?? []).length > 0,
    busy: (busy.data ?? []).map(toRange),
    booked: (bookings.data ?? []).map(bookingRange),
  };
}

/** What stops a session starting at `start` on an otherwise open grid slot. */
function conflictAt(
  schedule: DaySchedule,
  date: string,
  start: number,
  durationMinutes: number
): SlotProblem | null {
  if (isPast(date, start)) return "past";
  if (schedule.blocked) return "blocked";
  const session = { start, end: start + durationMinutes };
  if (schedule.busy.some((w) => rangesOverlap(w, session))) return "busy";
  if (schedule.booked.some((b) => rangesOverlap(b, session))) return "overlap";
  return null;
}

/**
 * The start times ("HH:MM", ascending) a session of this length can be booked
 * at on this date: inside the weekly or date-specific availability with room
 * to finish, on a day that isn't blocked, clear of Google Calendar busy time
 * and of every other active booking, and not already started.
 */
export async function availableSessionStarts(
  practitionerId: string,
  date: string,
  durationMinutes: number,
  options: SlotQueryOptions = {}
): Promise<string[]> {
  if (!isValidDate(date) || date < appNow().date) return [];
  const schedule = await loadDaySchedule(practitionerId, date, options);
  if (!schedule || schedule.blocked) return [];

  return sessionStarts(schedule.windows, durationMinutes)
    .filter((start) => conflictAt(schedule, date, start, durationMinutes) === null)
    .sort((a, b) => a - b)
    .map(toTime);
}

/**
 * Server-side check that a requested start is one the page would have offered.
 * Returns null when it is, or the reason it isn't.
 */
export async function checkSessionSlot(
  practitionerId: string,
  date: string,
  time: string,
  durationMinutes: number,
  options: SlotQueryOptions = {}
): Promise<SlotProblem | null> {
  if (!isValidDate(date) || !TIME_RE.test(time)) return "invalid";
  const start = toMinutes(time);
  if (isPast(date, start)) return "past";

  const schedule = await loadDaySchedule(practitionerId, date, options);
  if (!schedule) return "unverified";
  if (schedule.blocked) return "blocked";
  if (!sessionStarts(schedule.windows, durationMinutes).includes(start)) return "outside_hours";
  return conflictAt(schedule, date, start, durationMinutes);
}

/**
 * #32 with durations — the account already has a session overlapping this one,
 * with any therapist.
 *
 * Terms §4: a parent books for their children from their own account, so a
 * session for a minor only clashes with another one for the same minor, and
 * the parent's own sessions only with each other. Otherwise a parent could
 * never book two children in at the same time.
 */
export async function patientHasOverlap(
  patientId: string,
  date: string,
  time: string,
  durationMinutes: number,
  who: { minorName?: string | null; excludeBookingId?: string | null } = {}
): Promise<boolean> {
  const admin = createAdminClient();
  let query = admin
    .from("bookings")
    .select("id, scheduled_time, duration_minutes, for_minor, minor_name")
    .eq("patient_id", patientId)
    .eq("scheduled_date", date)
    .in("status", [...ACTIVE_BOOKING_STATUSES]);
  if (who.excludeBookingId) query = query.neq("id", who.excludeBookingId);

  const { data, error } = await query;
  if (error) {
    console.error("[availability] patient clash check failed:", error);
    return false;
  }

  const person = (row: { for_minor?: boolean | null; minor_name?: string | null }) =>
    row.for_minor ? (row.minor_name ?? "").trim().toLowerCase() : null;
  const target = who.minorName ? who.minorName.trim().toLowerCase() : null;
  const start = toMinutes(time);
  const session = { start, end: start + durationMinutes };

  return (data ?? []).some(
    (row) => person(row) === target && rangesOverlap(bookingRange(row), session)
  );
}

/**
 * Called right after a booking is inserted. Two requests at overlapping but
 * different start times can both pass checkSessionSlot, and the partial unique
 * index (#30) only compares exact start times — so the newer of the two sees
 * the older one here and backs out. Oldest wins; ties go to the lower id, so
 * exactly one of them survives.
 */
export async function lostOverlapRace(
  practitionerId: string,
  date: string,
  bookingId: string
): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("bookings")
    .select("id, scheduled_time, duration_minutes, created_at")
    .eq("practitioner_id", practitionerId)
    .eq("scheduled_date", date)
    .in("status", [...ACTIVE_BOOKING_STATUSES]);
  if (error || !data) return false;

  const own = data.find((b) => b.id === bookingId);
  if (!own) return false;
  const ownRange = bookingRange(own);

  return data.some(
    (b) =>
      b.id !== bookingId &&
      rangesOverlap(bookingRange(b), ownRange) &&
      (b.created_at < own.created_at || (b.created_at === own.created_at && b.id < own.id))
  );
}
