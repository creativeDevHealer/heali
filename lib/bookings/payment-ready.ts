import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { practitionerNewBookingEmail } from "@/lib/email/templates";
import { localeForUser } from "@/lib/email/locale";
import { inngest } from "@/lib/inngest/client";
import { localisedName } from "@/lib/taxonomy/localised";
import { fetchBookingExtras } from "@/lib/bookings/booking-extras";

export async function notifyPractitionerBookingReady(bookingId: string) {
  const admin = createAdminClient();

  const { data: booking } = await admin
    .from("bookings")
    .select(
      "id, patient_id, practitioner_id, domain_id, scheduled_date, scheduled_time, status"
    )
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking || booking.status !== "pending_practitioner_approval") return;

  try {
    const { data: pracProfile } = await admin
      .from("practitioner_profiles")
      .select("user_id, is_spa")
      .eq("id", booking.practitioner_id)
      .maybeSingle();
    if (!pracProfile) return;

    const [{ data: pracUser }, { data: patientUser }, { data: domain }] = await Promise.all([
      admin.from("users").select("full_name, email").eq("id", pracProfile.user_id).maybeSingle(),
      admin.from("users").select("full_name").eq("id", booking.patient_id).maybeSingle(),
      admin.from("treatment_domains").select("name, name_en").eq("id", booking.domain_id).maybeSingle(),
    ]);

    await admin.from("notifications").insert({
      user_id: pracProfile.user_id,
      type: "new_booking",
      payload: {
        bookingId: booking.id,
        patientName: patientUser?.full_name ?? "",
        domain: domain?.name ?? "",
        scheduledDate: booking.scheduled_date,
        scheduledTime: booking.scheduled_time,
      },
    });

    if (pracUser?.email) {
      const pracLocale = await localeForUser(pracProfile.user_id as string);
      const extras = (await fetchBookingExtras([booking.id as string])).get(booking.id as string);
      const { subject, html } = practitionerNewBookingEmail({
        practitionerName: pracUser.full_name ?? "",
        patientName: patientUser?.full_name ?? "",
        domain: localisedName(domain, pracLocale),
        date: booking.scheduled_date as string,
        time: booking.scheduled_time as string,
        durationMinutes: extras?.durationMinutes,
        minor: extras?.minor ?? null,
        atSpa: Boolean(pracProfile.is_spa),
        locale: pracLocale,
      });
      await sendEmail({ to: pracUser.email, subject, html });
    }
  } catch (err) {
    console.error("[notifyPractitionerBookingReady] notification failed:", err);
  }

  try {
    await inngest.send({
      name: "booking/awaiting-approval",
      data: {
        bookingId: booking.id,
        scheduledDate: booking.scheduled_date,
        scheduledTime: booking.scheduled_time,
      },
    });
  } catch (err) {
    console.error("[notifyPractitionerBookingReady] inngest send failed:", err);
  }
}

