import { inngest } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { surveyEmail } from "@/lib/email/templates";
import { emailDirection, localeForUser } from "@/lib/email/locale";
import { addBookingToTherapistCalendar } from "@/lib/google/events";

/**
 * Fires ~2 hours after a patient scans the practitioner's QR. Sends them
 * the satisfaction survey link.
 *
 * Triggered by emitting `booking/qr.scanned` from the QR scan handler.
 */
export const sendSurveyAfterScan = inngest.createFunction(
  { id: "send-survey-after-scan", name: "Send survey 2h after QR scan" },
  { event: "booking/qr.scanned" },
  async ({ event, step }) => {
    const bookingId = event.data.bookingId as string;
    if (!bookingId) {
      return { skipped: "missing bookingId" };
    }

    // Wait 2 hours after the scan before nudging.
    await step.sleep("wait-2h", "2h");

    await step.run("send-email", async () => {
      const admin = createAdminClient();
      const { data: booking } = await admin
        .from("bookings")
        .select(`
          id, patient_id, practitioner_id, qr_scanned_at,
          practitioner_profiles!inner (users!inner (full_name))
        `)
        .eq("id", bookingId)
        .single();
      if (!booking) return { skipped: "booking not found" };

      const { data: patient } = await admin
        .from("users")
        .select("full_name, email")
        .eq("id", booking.patient_id)
        .single();
      if (!patient?.email) return { skipped: "no patient email" };

      const profile = booking.practitioner_profiles as unknown as { users: { full_name: string } };
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://heali.co.il";

      // A job at 03:00 has no request to read a language cookie from, so the
      // patient's stored preference is the only thing that can pick the wording.
      const locale = await localeForUser(booking.patient_id as string);

      const { subject, html } = surveyEmail({
        patientName: patient.full_name ?? "",
        practitionerName: profile.users?.full_name ?? "",
        surveyUrl: `${siteUrl}/survey/${bookingId}`,
        locale,
      });
      await sendEmail({ to: patient.email, subject, html });
      return { sent: patient.email };
    });
  }
);

/**
 * Daily reminder for admins about practitioner applications that have
 * been sitting in "submitted" state for more than 3 days.
 *
 * Triggered by a cron schedule (Inngest "cron" trigger). Inert until
 * Inngest cloud picks up the cron.
 */
export const practitionerApprovalReminder = inngest.createFunction(
  { id: "practitioner-approval-reminder", name: "Practitioner approval reminder" },
  { cron: "0 9 * * *" }, // 09:00 daily, server time
  async ({ step }) => {
    return await step.run("scan", async () => {
      const admin = createAdminClient();
      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
      const { data: stale } = await admin
        .from("practitioner_profiles")
        .select("id, user_id, updated_at, users!inner(full_name)")
        .eq("verification_status", "submitted")
        .lt("updated_at", threeDaysAgo);
      if (!stale || stale.length === 0) return { reminded: 0 };

      // Notify every admin user via the in-app notifications table.
      const { data: admins } = await admin.from("users").select("id").eq("role", "admin");
      if (!admins || admins.length === 0) return { reminded: 0 };

      const rows = stale.flatMap((p) => {
        const profile = p as Record<string, unknown>;
        const users = profile.users as unknown as { full_name: string };
        return admins.map((a) => ({
          user_id: (a as { id: string }).id,
          type: "practitioner_approval_stale",
          payload: {
            practitionerId: profile.id,
            practitionerName: users?.full_name ?? "",
          },
        }));
      });
      if (rows.length > 0) {
        await admin.from("notifications").insert(rows);
      }
      return { reminded: stale.length };
    });
  }
);

/**
 * Auto-confirm a booking the practitioner hasn't answered — patient notes
 * #31 and #52.
 *
 * The patient is told "the practitioner confirms within 24 hours" and that
 * silence means approval, so something has to actually perform that. Emitting
 * `booking/created` starts a 24h timer; if the booking is still awaiting the
 * practitioner when it fires, it flips to confirmed and the patient is told.
 *
 * Re-checking status inside the step is what makes this safe to run late or
 * twice: a booking already confirmed, declined or cancelled in the meantime is
 * left exactly as it is.
 */
export const autoApproveBookingAfter24h = inngest.createFunction(
  { id: "auto-approve-booking-24h", name: "Auto-approve booking after 24h" },
  { event: "booking/created" },
  async ({ event, step }) => {
    const bookingId = event.data.bookingId as string;
    if (!bookingId) return { skipped: "missing bookingId" };

    await step.sleep("wait-24h", "24h");

    return await step.run("confirm-if-still-pending", async () => {
      const admin = createAdminClient();
      const { data: booking } = await admin
        .from("bookings")
        .select(`
          id, patient_id, status, scheduled_date, scheduled_time,
          practitioner_profiles!inner (users!inner (full_name))
        `)
        .eq("id", bookingId)
        .single();
      if (!booking) return { skipped: "booking not found" };

      // The practitioner (or the patient) already acted — leave it alone.
      if (!["requested", "pending_practitioner_approval"].includes(booking.status)) {
        return { skipped: `status is ${booking.status}` };
      }

      const { error } = await admin
        .from("bookings")
        .update({ status: "confirmed", updated_at: new Date().toISOString() })
        .eq("id", bookingId)
        // Guard against a race with a practitioner acting right now.
        .in("status", ["requested", "pending_practitioner_approval"]);
      if (error) {
        console.error("[autoApproveBookingAfter24h] update failed:", error);
        throw error; // let Inngest retry
      }

      // Confirmed without the therapist acting — it still goes on their
      // Google Calendar, exactly as a manual approval would.
      await addBookingToTherapistCalendar(bookingId);

      const profile = booking.practitioner_profiles as unknown as {
        users: { full_name: string };
      };

      // #52 — "Once approved, an email is being sent to the patient."
      await admin.from("notifications").insert({
        user_id: booking.patient_id,
        type: "booking_approved",
        payload: {
          bookingId,
          practitionerName: profile.users?.full_name ?? "",
          scheduledDate: booking.scheduled_date,
          scheduledTime: booking.scheduled_time,
          auto: true,
        },
      });

      const { data: patient } = await admin
        .from("users")
        .select("full_name, email")
        .eq("id", booking.patient_id)
        .single();
      if (patient?.email) {
        const locale = await localeForUser(booking.patient_id as string);
        const he = locale !== "en";
        const practitionerName = profile.users?.full_name ?? (he ? "המטפל" : "your therapist");
        await sendEmail({
          to: patient.email,
          subject: he ? "הטיפול שלך אושר" : "Your session is confirmed",
          html: `<div dir="${emailDirection(locale)}"><p>${
            he ? `שלום ${patient.full_name ?? ""},` : `Hello ${patient.full_name ?? ""},`
          }</p><p>${
            he
              ? `הטיפול עם ${practitionerName} בתאריך ${booking.scheduled_date} בשעה ${booking.scheduled_time} אושר.`
              : `Your session with ${practitionerName} on ${booking.scheduled_date} at ${booking.scheduled_time} has been confirmed.`
          }</p></div>`,
        });
      }

      return { confirmed: bookingId };
    });
  }
);
