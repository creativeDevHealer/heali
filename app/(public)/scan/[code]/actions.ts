"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { inngest } from "@/lib/inngest/client";
import { emitLifecycleEvent } from "@/lib/inngest/lifecycle-events";
import { getTranslations } from "next-intl/server";
import { appNow } from "@/lib/availability/app-time";
import { sendEmail } from "@/lib/email/client";
import { localeForUser } from "@/lib/email/locale";
import { practitionerAttendanceConfirmedEmail } from "@/lib/email/templates";
import { loadBookingParties } from "@/lib/bookings/notify";
import { localisedName } from "@/lib/taxonomy/localised";
import { publicSiteUrl } from "@/lib/site-url";

interface AttendanceResult {
  success: boolean;
  error?: string;
  practitionerName?: string;
}

export async function confirmAttendance(qrCode: string): Promise<AttendanceResult> {
  const t = await getTranslations("actionErrors");
  const tScan = await getTranslations("surveyScan");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) return { success: false, error: t("signInToConfirmAttendance") };

  // Find practitioner by QR code URL. Through the service role: the token is
  // the secret, and a therapist whose profile is hidden from the public list
  // (e.g. still waiting on a photo) still sees patients.
  const { data: practitioner } = await createAdminClient()
    .from("practitioner_profiles")
    .select("id, qr_code_url, display_name")
    .eq("qr_code_url", qrCode)
    .single();

  if (!practitioner) {
    return { success: false, error: t("invalidQrCode") };
  }

  // Only allow completing a booking on/after its scheduled date — never a
  // future appointment (prevents a patient self-completing early to unlock the
  // review flow). Pick the most recent eligible confirmed booking. "Today" is
  // Israel's: the UTC date is still yesterday for the first hours of the day.
  const today = appNow().date;

  const { data: booking } = await supabase
    .from("bookings")
    .select("id, scheduled_date, scheduled_time, domain_id")
    .eq("patient_id", user.id)
    .eq("practitioner_id", practitioner.id)
    .eq("status", "confirmed")
    // Agreement §8.2 — the therapist has reported that the patient never came.
    // The QR is a fixed code a patient can keep a photo of, so a scan after
    // that report proves nothing; the admin reviewing the report decides.
    .or("outcome_report.is.null,outcome_report.neq.no_show")
    .lte("scheduled_date", today)
    .order("scheduled_date", { ascending: false })
    .order("scheduled_time", { ascending: false })
    .limit(1)
    .single();

  if (!booking) {
    return { success: false, error: t("noConfirmedBookingWithPractitioner") };
  }

  // Mark as completed. Service role — status and qr_scanned_at are what the
  // therapist is paid on, so only the server writes them
  // (db/migrations/2026-10-security.sql). The filters repeat the checks above
  // on the write itself: this patient's own booking, still confirmed.
  const { data: completed, error: updateError } = await createAdminClient()
    .from("bookings")
    .update({
      status: "completed",
      qr_scanned_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", booking.id)
    .eq("patient_id", user.id)
    .eq("status", "confirmed")
    .select("id");

  // Nothing updated: the booking stopped being confirmed since it was read
  // (cancelled in the meantime, say) — there is no session to confirm.
  if (updateError || !completed || completed.length === 0) {
    return { success: false, error: tScan("scanConfirmError") };
  }

  // Emit the event Inngest listens for — schedules the survey email 2h
  // from now. No-op locally without INNGEST_EVENT_KEY.
  try {
    await inngest.send({
      name: "booking/qr.scanned",
      data: { bookingId: booking.id },
    });
  } catch (err) {
    console.error("[scan] inngest send failed:", err);
  }
  // Client notes 2026-10-04 (part 3) — the treatment took place: the first-
  // treatment and package-finished emails (lib/inngest/lifecycle-emails.ts).
  await emitLifecycleEvent({
    name: "booking/completed",
    data: { bookingId: booking.id as string, source: "qr_scan" },
  });

  await notifyTherapistOfAttendance({
    bookingId: booking.id as string,
    patientId: user.id,
    practitionerId: practitioner.id as string,
    domainId: (booking.domain_id as string | null) ?? null,
    scheduledDate: booking.scheduled_date as string,
    scheduledTime: String(booking.scheduled_time).slice(0, 5),
  });

  return { success: true, practitionerName: (practitioner.display_name as string) ?? "" };
}

/**
 * PRD §9.3 — "when the patient scans the QR code, send a notification to the
 * practitioner". In the app and by email, in the therapist's own language.
 * Best-effort: the attendance is already recorded, so a failure here is logged
 * and never undoes it.
 */
async function notifyTherapistOfAttendance(args: {
  bookingId: string;
  patientId: string;
  practitionerId: string;
  domainId: string | null;
  scheduledDate: string;
  scheduledTime: string;
}) {
  try {
    const admin = createAdminClient();
    const parties = await loadBookingParties(args.patientId, args.practitionerId);
    if (!parties.practitioner.userId) return;

    // Structured data only; the panel words it in the reader's language.
    const { error: notifyError } = await admin.from("notifications").insert({
      user_id: parties.practitioner.userId,
      type: "attendance_confirmed",
      payload: {
        bookingId: args.bookingId,
        patientName: parties.patient.name,
        scheduledDate: args.scheduledDate,
        scheduledTime: args.scheduledTime,
      },
    });
    if (notifyError) console.error("[scan] therapist notification failed:", notifyError);

    if (parties.practitioner.email) {
      const locale = await localeForUser(parties.practitioner.userId);
      const { data: domain } = args.domainId
        ? await admin
            .from("treatment_domains")
            .select("name, name_en")
            .eq("id", args.domainId)
            .maybeSingle()
        : { data: null };
      const { subject, html } = practitionerAttendanceConfirmedEmail({
        practitionerName: parties.practitioner.name,
        patientName: parties.patient.name,
        domain: localisedName(domain, locale),
        date: args.scheduledDate,
        time: args.scheduledTime,
        dashboardUrl: `${publicSiteUrl()}/dashboard`,
        locale,
      });
      await sendEmail({ to: parties.practitioner.email, subject, html });
    }
  } catch (err) {
    console.error("[scan] therapist attendance notice failed:", err);
  }
}
