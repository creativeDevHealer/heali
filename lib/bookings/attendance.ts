import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { inngest } from "@/lib/inngest/client";
import { emitLifecycleEvent } from "@/lib/inngest/lifecycle-events";
import { sendEmail } from "@/lib/email/client";
import { localeForUser } from "@/lib/email/locale";
import {
  practitionerAttendanceConfirmedEmail,
  attendanceRecordedPatientEmail,
} from "@/lib/email/templates";
import { loadBookingParties } from "@/lib/bookings/notify";
import { localisedName } from "@/lib/taxonomy/localised";
import { publicSiteUrl } from "@/lib/site-url";

/**
 * What happens once a session is confirmed as having taken place, whichever
 * way it was confirmed: the therapist's printed card (/scan/<therapist token>,
 * signed in) or the per-appointment code they show on their phone
 * (/attend/<booking token>, no sign-in).
 *
 * Everything here runs after the booking row is already marked complete, so a
 * failure is logged and never undoes the attendance.
 */
export interface AttendanceNoticeArgs {
  bookingId: string;
  patientId: string;
  practitionerId: string;
  domainId: string | null;
  scheduledDate: string;
  scheduledTime: string;
  /** True for the signed-out flow: the patient is told, so they can dispute. */
  tellPatient?: boolean;
}

export async function afterAttendanceConfirmed(args: AttendanceNoticeArgs): Promise<void> {
  // The survey nudge, two hours later.
  try {
    await inngest.send({ name: "booking/qr.scanned", data: { bookingId: args.bookingId } });
  } catch (err) {
    console.error("[attendance] inngest send failed:", err);
  }

  // Client notes 2026-10-04 (part 3) — the first-treatment and package-finished
  // emails (lib/inngest/lifecycle-emails.ts).
  await emitLifecycleEvent({
    name: "booking/completed",
    data: { bookingId: args.bookingId, source: "qr_scan" },
  });

  await notifyParties(args);
}

/**
 * PRD §9.3 — the therapist is told, in the app and by email, in their own
 * language. In the signed-out flow the patient is told as well: nobody proved
 * who they were, so the person whose session it is has to be able to see that
 * it was closed and say otherwise.
 */
async function notifyParties(args: AttendanceNoticeArgs): Promise<void> {
  try {
    const admin = createAdminClient();
    const parties = await loadBookingParties(args.patientId, args.practitionerId);

    const { data: domain } = args.domainId
      ? await admin
          .from("treatment_domains")
          .select("name, name_en")
          .eq("id", args.domainId)
          .maybeSingle()
      : { data: null };

    if (parties.practitioner.userId) {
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
      if (notifyError) console.error("[attendance] therapist notification failed:", notifyError);

      if (parties.practitioner.email) {
        const locale = await localeForUser(parties.practitioner.userId);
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
    }

    if (args.tellPatient && parties.patient.email) {
      const locale = await localeForUser(args.patientId);
      const { subject, html } = attendanceRecordedPatientEmail({
        patientName: parties.patient.name,
        practitionerName: parties.practitioner.name,
        domain: localisedName(domain, locale),
        date: args.scheduledDate,
        time: args.scheduledTime,
        treatmentsUrl: `${publicSiteUrl()}/my-treatments`,
        locale,
      });
      await sendEmail({ to: parties.patient.email, subject, html });
    }
  } catch (err) {
    console.error("[attendance] notices failed:", err);
  }
}
