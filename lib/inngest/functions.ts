import { inngest } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import {
  adminBookingAwaitingApprovalEmail,
  practitionerApprovalReminderEmail,
  surveyEmail,
} from "@/lib/email/templates";
import { localeForUser, localesForEmails } from "@/lib/email/locale";
import { localisedName, type LocalisableName } from "@/lib/taxonomy/localised";
import { APP_TIME_ZONE } from "@/lib/google/calendar";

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

// ── Bookings awaiting the therapist ─────────────────────────────────────────

const HOUR = 60 * 60 * 1000;
/** Hours after the request at which the therapist is reminded. */
const REMINDER_HOURS = [3, 24, 48, 72];
/** From the reminder at this index on, the Heali team is told as well. */
const ESCALATE_FROM = 1;
/** However the reminders fall, one last call goes out this long before the session. */
const FINAL_CALL_BEFORE_SESSION = 2 * HOUR;
const AWAITING_STATUSES = ["requested", "pending_practitioner_approval"];

/**
 * A booking's date and time are Israel wall-clock values; this is the instant
 * they name. The zone's offset is read for that very moment, so it is right on
 * both sides of a daylight-saving change.
 */
function israelWallClockToUtc(date: string, time: string): number {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: APP_TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(asUtc));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wallClock = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
  return asUtc - (wallClock - asUtc);
}

interface ReminderOutcome {
  stop: boolean;
  reason?: string;
  escalated?: boolean;
}

async function remindPendingBooking(params: {
  bookingId: string;
  scheduledDate: string;
  scheduledTime: string;
  escalate: boolean;
  hoursWaiting: number;
}): Promise<ReminderOutcome> {
  const admin = createAdminClient();
  const { data: booking } = await admin
    .from("bookings")
    .select(`
      id, status, patient_id, practitioner_id, domain_id, scheduled_date, scheduled_time,
      practitioner_profiles!inner ( user_id, display_name, users!inner ( full_name, email ) )
    `)
    .eq("id", params.bookingId)
    .maybeSingle();
  if (!booking) return { stop: true, reason: "booking not found" };

  // Approved, declined or cancelled in the meantime — nothing left to chase.
  if (!AWAITING_STATUSES.includes(booking.status as string)) {
    return { stop: true, reason: `status is ${booking.status}` };
  }
  const time = String(booking.scheduled_time).slice(0, 5);
  // Rescheduled since this run started: the reschedule started a run of its
  // own for the new time, and two would remind twice.
  if (booking.scheduled_date !== params.scheduledDate || time !== params.scheduledTime.slice(0, 5)) {
    return { stop: true, reason: "rescheduled" };
  }

  const profile = booking.practitioner_profiles as unknown as {
    user_id: string;
    display_name: string | null;
    users: { full_name: string | null; email: string | null };
  };
  const { data: patient } = await admin
    .from("users")
    .select("full_name")
    .eq("id", booking.patient_id)
    .maybeSingle();
  const { data: domain } = booking.domain_id
    ? await admin.from("treatment_domains").select("name, name_en").eq("id", booking.domain_id).maybeSingle()
    : { data: null };

  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://heali.co.il").replace(/\/$/, "");
  const patientName = (patient?.full_name as string) ?? "";
  const therapistName = profile.users?.full_name || profile.display_name || "";
  const details = {
    bookingId: params.bookingId,
    patientName,
    scheduledDate: params.scheduledDate,
    scheduledTime: time,
    hoursWaiting: params.hoursWaiting,
  };

  // The therapist — in the bell and by email, in their own language.
  await admin.from("notifications").insert({
    user_id: profile.user_id,
    type: "booking_approval_reminder",
    payload: details,
  });
  if (profile.users?.email) {
    const locale = await localeForUser(profile.user_id);
    const { subject, html } = practitionerApprovalReminderEmail({
      practitionerName: therapistName,
      patientName,
      domain: localisedName(domain as LocalisableName | null, locale),
      date: params.scheduledDate,
      time,
      hoursWaiting: params.hoursWaiting,
      dashboardUrl: `${siteUrl}/dashboard`,
      locale,
    });
    await sendEmail({ to: profile.users.email, subject, html });
  }

  if (!params.escalate) return { stop: false };

  // The Heali team — so someone can call the therapist, or the patient.
  const { data: admins } = await admin.from("users").select("id, email").eq("role", "admin");
  if (admins && admins.length > 0) {
    await admin.from("notifications").insert(
      admins.map((a: { id: string }) => ({
        user_id: a.id,
        type: "booking_approval_overdue",
        payload: { ...details, practitionerId: booking.practitioner_id, practitionerName: therapistName },
      }))
    );
    const adminEmails = admins
      .map((a: { email: string | null }) => a.email)
      .filter((email): email is string => Boolean(email));
    const adminLocales = await localesForEmails(adminEmails);
    await Promise.all(
      adminEmails.map((email) => {
        const locale = adminLocales.get(email.trim().toLowerCase()) ?? "he";
        const { subject, html } = adminBookingAwaitingApprovalEmail({
          practitionerName: therapistName,
          patientName,
          domain: localisedName(domain as LocalisableName | null, locale),
          date: params.scheduledDate,
          time,
          hoursWaiting: params.hoursWaiting,
          adminUrl: `${siteUrl}/admin/treatments`,
          locale,
        });
        return sendEmail({ to: email, subject, html });
      })
    );
  }
  return { stop: false, escalated: true };
}

/**
 * Bookings are never approved on the therapist's behalf (client, 2026-09-11 —
 * this replaces the old 24-hour auto-approval). While one waits, the therapist
 * is reminded 3 hours after the request and then daily; from the 24-hour mark
 * the Heali team is alerted too. A session sooner than that gets one final
 * call two hours before it starts, to both.
 *
 * Emitted as `booking/awaiting-approval` by a new booking and by a reschedule,
 * with the date and time it was requested for. Every step re-reads the booking
 * and stops as soon as it is answered, cancelled or moved.
 */
export const bookingApprovalReminders = inngest.createFunction(
  { id: "booking-approval-reminders", name: "Remind therapist of a booking awaiting approval" },
  { event: "booking/awaiting-approval" },
  async ({ event, step }) => {
    const { bookingId, scheduledDate, scheduledTime } = event.data as {
      bookingId?: string;
      scheduledDate?: string;
      scheduledTime?: string;
    };
    if (!bookingId || !scheduledDate || !scheduledTime) return { skipped: "missing booking data" };

    const requestedAt = event.ts ?? Date.now();
    const sessionAt = israelWallClockToUtc(scheduledDate, scheduledTime);
    const finalCall = sessionAt - FINAL_CALL_BEFORE_SESSION;

    for (let i = 0; i < REMINDER_HOURS.length; i++) {
      const due = requestedAt + REMINDER_HOURS[i] * HOUR;
      const last = i === REMINDER_HOURS.length - 1 || due >= finalCall;
      const at = due >= finalCall ? Math.max(requestedAt + HOUR / 2, finalCall) : due;
      if (at >= sessionAt) return { stopped: "session time reached" };

      await step.sleepUntil(`wait-${i}`, new Date(at));
      const outcome = await step.run(`remind-${i}`, () =>
        remindPendingBooking({
          bookingId,
          scheduledDate,
          scheduledTime,
          escalate: i >= ESCALATE_FROM || last,
          hoursWaiting: Math.max(1, Math.round((at - requestedAt) / HOUR)),
        })
      );
      if (outcome.stop || last) return outcome;
    }
    return { done: true };
  }
);
