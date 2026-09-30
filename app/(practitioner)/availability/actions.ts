"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLocale, getTranslations } from "next-intl/server";
import { localisedName, type LocalisableName } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { fetchBookingExtras } from "@/lib/bookings/booking-extras";
import type { BookingMinor } from "@/lib/bookings/minor";
import { appNow } from "@/lib/availability/app-time";
import { DEFAULT_SESSION_MINUTES } from "@/lib/availability/duration";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface AvailabilitySlot {
  id: string;
  weekday: number;
  startTime: string;
  endTime: string;
}

export interface BlockedDate {
  id: string;
  blockedDate: string;
}

export async function fetchAvailability(): Promise<{
  slots: AvailabilitySlot[];
  blocks: BlockedDate[];
}> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { slots: [], blocks: [] };

  // Get practitioner profile ID
  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();

  if (!profile) return { slots: [], blocks: [] };

  const [slotsRes, blocksRes] = await Promise.all([
    supabase
      .from("practitioner_availability")
      .select("id, weekday, start_time, end_time")
      .eq("practitioner_id", profile.id)
      .order("weekday")
      .order("start_time"),
    supabase
      .from("availability_blocks")
      .select("id, blocked_date")
      .eq("practitioner_id", profile.id)
      .order("blocked_date"),
  ]);

  return {
    slots: (slotsRes.data ?? []).map((s) => ({
      id: s.id,
      weekday: s.weekday,
      startTime: s.start_time,
      endTime: s.end_time,
    })),
    blocks: (blocksRes.data ?? []).map((b) => ({
      id: b.id,
      blockedDate: b.blocked_date,
    })),
  };
}

export async function saveAvailabilitySlot(
  weekday: number,
  startTime: string,
  endTime: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  // Validate the slot: valid weekday, HH:MM times, start strictly before end.
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
    return { success: false, error: t("invalidWeekday") };
  }
  if (!timeRe.test(startTime) || !timeRe.test(endTime) || startTime >= endTime) {
    return { success: false, error: t("invalidTimeRange") };
  }

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();

  if (!profile) return { success: false, error: t("profileNotFound") };

  // Reject a range that overlaps an existing slot on the same weekday.
  const { data: existingSlots } = await supabase
    .from("practitioner_availability")
    .select("start_time, end_time")
    .eq("practitioner_id", profile.id)
    .eq("weekday", weekday);
  const overlaps = (existingSlots ?? []).some(
    (s: { start_time: string; end_time: string }) => startTime < s.end_time && endTime > s.start_time
  );
  if (overlaps) return { success: false, error: t("availabilityOverlaps") };

  const { error } = await supabase
    .from("practitioner_availability")
    .insert({
      practitioner_id: profile.id,
      weekday,
      start_time: startTime,
      end_time: endTime,
    });

  if (error) return { success: false, error: t("availabilitySaveFailed") };
  return { success: true };
}

export async function deleteAvailabilitySlot(slotId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("unauthorized") };

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();
  if (!profile) return { success: false, error: t("unauthorized") };

  // Scope the delete to the caller's practitioner_id so a logged-in user
  // can't drop someone else's slots by guessing IDs.
  const { data, error } = await supabase
    .from("practitioner_availability")
    .delete()
    .eq("id", slotId)
    .eq("practitioner_id", profile.id)
    .select("id")
    .maybeSingle();

  if (error) return { success: false, error: t("availabilityDeleteFailed") };
  if (!data) return { success: false, error: t("unauthorized") };
  return { success: true };
}

export async function addBlockedDate(date: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();

  if (!profile) return { success: false, error: t("profileNotFound") };

  const { error } = await supabase
    .from("availability_blocks")
    .insert({
      practitioner_id: profile.id,
      blocked_date: date,
    });

  if (error) return { success: false, error: t("blockDateFailed") };
  return { success: true };
}

export async function removeBlockedDate(blockId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("unauthorized") };

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();
  if (!profile) return { success: false, error: t("unauthorized") };

  const { data, error } = await supabase
    .from("availability_blocks")
    .delete()
    .eq("id", blockId)
    .eq("practitioner_id", profile.id)
    .select("id")
    .maybeSingle();

  if (error) return { success: false, error: t("unblockDateFailed") };
  if (!data) return { success: false, error: t("unauthorized") };
  return { success: true };
}

// ── Daily view (Screen 29) — bookings overlay for the /availability "Daily View" tab.
// Reads scope to the caller's practitioner_profile so a logged-in non-owner
// can't pull someone else's schedule.

export interface BookingForCalendar {
  id: string;
  scheduledDate: string;
  scheduledTime: string;
  status: "confirmed" | "pending_practitioner_approval";
  patientName: string;
  domainName: string;
  priceAtBooking: number;
  /**
   * Terms §4 — the length snapshotted on the booking. The day view drew every
   * session as one hour; a 90-minute one now fills 90 minutes of the grid.
   */
  durationMinutes: number;
  /** Terms §4 — set when a parent/guardian booked the session for a minor. */
  minor: BookingMinor | null;
}

/**
 * Rows as the calendar shows them: names in the therapist's language, and the
 * session length and minor details read on their own (fetchBookingExtras), so
 * a failure there costs the details rather than the whole calendar.
 */
async function toCalendarBookings(rows: Record<string, unknown>[]): Promise<BookingForCalendar[]> {
  const tLabels = await getTranslations("actionLabels");
  const locale = (await getLocale()) as Locale;
  const extras = await fetchBookingExtras(rows.map((b) => b.id as string));
  return rows.map((b) => {
    const patient = b.users as { full_name: string } | null;
    const domain = b.treatment_domains as LocalisableName | null;
    const id = b.id as string;
    return {
      id,
      scheduledDate: b.scheduled_date as string,
      scheduledTime: String(b.scheduled_time ?? "").slice(0, 5),
      status: b.status as "confirmed" | "pending_practitioner_approval",
      patientName: patient?.full_name ?? tLabels("patientFallback"),
      // Shown on the therapist's own calendar, so it follows their language.
      domainName: localisedName(domain, locale) || tLabels("treatmentFallback"),
      priceAtBooking: Number(b.price_at_booking ?? 0),
      durationMinutes: extras.get(id)?.durationMinutes ?? DEFAULT_SESSION_MINUTES,
      minor: extras.get(id)?.minor ?? null,
    };
  });
}

async function getPractitionerProfileId(): Promise<string | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();
  return profile?.id ?? null;
}

export async function fetchBookingsForRange(
  startDate: string,
  endDate: string
): Promise<BookingForCalendar[]> {
  const practitionerId = await getPractitionerProfileId();
  if (!practitionerId) return [];

  const admin = createAdminClient();
  const { data } = await admin
    .from("bookings")
    .select(`
      id, scheduled_date, scheduled_time, status, price_at_booking,
      users!patient_id ( full_name ),
      treatment_domains!domain_id ( name, name_en )
    `)
    .eq("practitioner_id", practitionerId)
    .gte("scheduled_date", startDate)
    .lte("scheduled_date", endDate)
    .in("status", ["confirmed", "pending_practitioner_approval"])
    .order("scheduled_date")
    .order("scheduled_time");

  return toCalendarBookings((data ?? []) as Record<string, unknown>[]);
}

export async function fetchUpcomingBookingsForPractitioner(
  limit: number = 3
): Promise<BookingForCalendar[]> {
  const practitionerId = await getPractitionerProfileId();
  if (!practitionerId) return [];

  // Today in Israel — the server's UTC date is yesterday's until 02:00/03:00.
  const today = appNow().date;

  const admin = createAdminClient();
  const { data } = await admin
    .from("bookings")
    .select(`
      id, scheduled_date, scheduled_time, status, price_at_booking,
      users!patient_id ( full_name ),
      treatment_domains!domain_id ( name, name_en )
    `)
    .eq("practitioner_id", practitionerId)
    .gte("scheduled_date", today)
    .in("status", ["confirmed", "pending_practitioner_approval"])
    .order("scheduled_date")
    .order("scheduled_time")
    .limit(limit);

  return toCalendarBookings((data ?? []) as Record<string, unknown>[]);
}
