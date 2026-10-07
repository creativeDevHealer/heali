"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { getLocale, getTranslations } from "next-intl/server";
import { appNow } from "@/lib/availability/app-time";
import { afterAttendanceConfirmed } from "@/lib/bookings/attendance";
import { checkRateLimit } from "@/lib/rate-limit";
import { localisedName } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";

/**
 * Confirming a session from the code the therapist shows on their phone —
 * client request, 2026-10-06: "the therapist shows a barcode, the patient
 * photographs it, and it is redeemed without logging in."
 *
 * The identity the signed-in flow (/scan) got from the session is in the token
 * instead: it belongs to exactly one booking. On top of that the token is
 * single use (cleared on success) and only works from the appointment's own
 * date, so a photograph of the screen is worth nothing afterwards.
 */

export interface AttendanceBooking {
  practitionerName: string;
  domain: string;
  date: string;
  time: string;
  /** Already completed — the page says so instead of offering the button. */
  alreadyDone: boolean;
}

/** The appointment behind a token, for the page to show before confirming. */
export async function fetchAttendanceBooking(token: string): Promise<AttendanceBooking | null> {
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;

  const { data: booking } = await admin
    .from("bookings")
    .select("id, status, scheduled_date, scheduled_time, domain_id, practitioner_id, qr_scanned_at")
    .eq("attendance_token", token)
    .maybeSingle();

  if (!booking) return null;

  const [{ data: profile }, { data: domain }] = await Promise.all([
    admin
      .from("practitioner_profiles")
      .select("display_name")
      .eq("id", booking.practitioner_id as string)
      .maybeSingle(),
    booking.domain_id
      ? admin
          .from("treatment_domains")
          .select("name, name_en")
          .eq("id", booking.domain_id as string)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return {
    practitionerName: (profile?.display_name as string) ?? "",
    domain: localisedName(domain, locale),
    date: booking.scheduled_date as string,
    time: String(booking.scheduled_time).slice(0, 5),
    alreadyDone: booking.status === "completed" || Boolean(booking.qr_scanned_at),
  };
}

export async function confirmAttendanceByToken(
  token: string
): Promise<{ success: boolean; error?: string; practitionerName?: string }> {
  const t = await getTranslations("actionErrors");
  const tScan = await getTranslations("surveyScan");

  // Signed out, so the limit is per IP: a token is one booking, but a script
  // shouldn't be able to walk the token space.
  const rl = await checkRateLimit({ bucket: "attendance-confirm", max: 10, windowSeconds: 60 });
  if (!rl.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const admin = createAdminClient();
  const { data: booking } = await admin
    .from("bookings")
    .select(
      "id, status, patient_id, practitioner_id, domain_id, scheduled_date, scheduled_time, outcome_report"
    )
    .eq("attendance_token", token)
    .maybeSingle();

  if (!booking) return { success: false, error: t("invalidQrCode") };

  // The therapist has reported that this patient never came; the admin
  // reviewing that report decides, not a scan (agreement §8.2).
  if (booking.outcome_report === "no_show") {
    return { success: false, error: tScan("scanConfirmError") };
  }

  // Never before the day of the appointment — a code shown early must not let
  // a session be closed, and paid for, in advance.
  if ((booking.scheduled_date as string) > appNow().date) {
    return { success: false, error: t("noConfirmedBookingWithPractitioner") };
  }

  const { data: completed, error: updateError } = await admin
    .from("bookings")
    .update({
      status: "completed",
      qr_scanned_at: new Date().toISOString(),
      // Single use: the same photograph cannot close anything again.
      attendance_token: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", booking.id)
    .eq("status", "confirmed")
    .select("id");

  if (updateError || !completed || completed.length === 0) {
    // Cancelled, already completed, or never approved — nothing to confirm.
    return { success: false, error: tScan("scanConfirmError") };
  }

  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("display_name")
    .eq("id", booking.practitioner_id as string)
    .maybeSingle();

  await afterAttendanceConfirmed({
    bookingId: booking.id as string,
    patientId: booking.patient_id as string,
    practitionerId: booking.practitioner_id as string,
    domainId: (booking.domain_id as string | null) ?? null,
    scheduledDate: booking.scheduled_date as string,
    scheduledTime: String(booking.scheduled_time).slice(0, 5),
    // Nobody signed in, so the patient hears about it by email.
    tellPatient: true,
  });

  return { success: true, practitionerName: (profile?.display_name as string) ?? "" };
}
