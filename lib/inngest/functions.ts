import { inngest } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingColumnError } from "@/lib/supabase/schema-errors";
import { sendEmail } from "@/lib/email/client";
import { surveyEmail } from "@/lib/email/templates";
import { adminRequestExpiringEmail, approvalReminderEmail } from "@/lib/email/lifecycle-templates";
import { localeForUser, localesForEmails } from "@/lib/email/locale";
import { localisedName, type LocalisableName } from "@/lib/taxonomy/localised";
import { israelWallClockToUtc } from "@/lib/availability/app-time";
import { publicSiteUrl } from "@/lib/site-url";
import { AWAITING_APPROVAL_STATUSES, REQUEST_EXPIRY_HOURS } from "@/lib/bookings/lifecycle";
import {
  expireBookingRequest,
  findOverdueRequestIds,
  israelDateTime,
} from "@/lib/bookings/request-expiry";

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
      const siteUrl = publicSiteUrl();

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
 * Daily reminder for admins about practitioner applications that have been
 * waiting for approval ("submitted" or "pending_approval") for more than 3
 * days since they were submitted.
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
      // Both waiting states: admin can move a submission on to
      // "pending_approval", and that therapist is still waiting. The wait is
      // measured from `submitted_at`, which submitForApproval sets on every
      // submission; `updated_at` moves with every edit made during review (and
      // with the treatment-type price trigger), so a therapist could wait for
      // weeks without ever looking stale. Until db/migrations/2026-10-
      // practitioner.sql adds the column, the old `updated_at` reading is used.
      const pendingSince = async (column: "submitted_at" | "updated_at") =>
        admin
          .from("practitioner_profiles")
          .select(`id, user_id, ${column}, users!inner(full_name)`)
          .in("verification_status", ["submitted", "pending_approval"])
          .lt(column, threeDaysAgo);
      let { data: stale, error } = await pendingSince("submitted_at");
      if (error && isMissingColumnError(error)) {
        ({ data: stale, error } = await pendingSince("updated_at"));
      }
      if (error) console.error("[practitionerApprovalReminder] scan failed:", error);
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
/**
 * Hours after the request at which the therapist is reminded — all before the
 * 24-hour deadline, since at 24 hours the request lapses (Terms §5.2).
 */
const REMINDER_HOURS = [3, 12, 20];
/** From the reminder at this index on, the Heali team is told as well — while there's still time to call. */
const ESCALATE_FROM = 2;
/** However the reminders fall, one last call goes out this long before the session. */
const FINAL_CALL_BEFORE_SESSION = 2 * HOUR;
/**
 * A reminder running this much later than planned is skipped rather than sent.
 * It happens when a run resumes late — Inngest was down, or the run started
 * under the old 3/24/48/72-hour schedule — and a burst of catch-up reminders,
 * or one naming a deadline already gone, says nothing the expiry notice won't.
 */
const REMINDER_MAX_LATENESS = HOUR;

interface ReminderOutcome {
  stop: boolean;
  reason?: string;
  escalated?: boolean;
  skipped?: string;
}

async function remindPendingBooking(params: {
  bookingId: string;
  scheduledDate: string;
  scheduledTime: string;
  escalate: boolean;
  hoursWaiting: number;
  /** When this reminder was due, UTC ms. */
  plannedAt: number;
  /** When the request lapses, UTC ms. */
  deadline: number;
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
  if (!(AWAITING_APPROVAL_STATUSES as readonly string[]).includes(booking.status as string)) {
    return { stop: true, reason: `status is ${booking.status}` };
  }
  const time = String(booking.scheduled_time).slice(0, 5);
  // Rescheduled since this run started: the reschedule started a run of its
  // own for the new time, and two would remind twice.
  if (booking.scheduled_date !== params.scheduledDate || time !== params.scheduledTime.slice(0, 5)) {
    return { stop: true, reason: "rescheduled" };
  }
  const now = Date.now();
  if (now >= params.deadline || now - params.plannedAt > REMINDER_MAX_LATENESS) {
    return { stop: false, skipped: "running late" };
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

  const siteUrl = publicSiteUrl();
  const patientName = (patient?.full_name as string) ?? "";
  const therapistName = profile.users?.full_name || profile.display_name || "";
  const deadline = israelDateTime(params.deadline);
  const details = {
    bookingId: params.bookingId,
    patientName,
    scheduledDate: params.scheduledDate,
    scheduledTime: time,
    hoursWaiting: params.hoursWaiting,
    expiresDate: deadline.date,
    expiresTime: deadline.time,
  };

  // The therapist — in the bell and by email, in their own language.
  await admin.from("notifications").insert({
    user_id: profile.user_id,
    type: "booking_approval_reminder",
    payload: details,
  });
  if (profile.users?.email) {
    const locale = await localeForUser(profile.user_id);
    const { subject, html } = await approvalReminderEmail({
      practitionerName: therapistName,
      patientName,
      domain: localisedName(domain as LocalisableName | null, locale),
      date: params.scheduledDate,
      time,
      deadlineDate: deadline.date,
      deadlineTime: deadline.time,
      dashboardUrl: `${siteUrl}/dashboard`,
      locale,
    });
    await sendEmail({ to: profile.users.email, subject, html });
  }

  if (!params.escalate) return { stop: false };

  // The Heali team — so someone can call the therapist before the request lapses.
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
      adminEmails.map(async (email) => {
        const locale = adminLocales.get(email.trim().toLowerCase()) ?? "he";
        const { subject, html } = await adminRequestExpiringEmail({
          practitionerName: therapistName,
          patientName,
          date: params.scheduledDate,
          time,
          deadlineDate: deadline.date,
          deadlineTime: deadline.time,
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
 * this replaced the old 24-hour auto-approval). A request the therapist hasn't
 * answered within 24 hours lapses instead (Terms §5.2, Agreement §4.3) and is
 * settled like a decline — see `expireBookingRequest`.
 *
 * Until then the therapist is reminded 3, 12 and 20 hours after the request;
 * the 20-hour reminder alerts the Heali team too, while there is still time to
 * call. A session sooner than that gets one final call two hours before it
 * starts, to both, and the request lapses when the session would have begun.
 *
 * Emitted as `booking/awaiting-approval` by a new booking and by a reschedule,
 * with the date and time it was requested for — a reschedule starts the 24
 * hours over. Every step re-reads the booking and stops as soon as it is
 * answered, cancelled or moved. `expireStaleBookingRequests` is the safety net
 * for a run that never reaches its deadline.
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
    // The rule in `requestDeadlineMs`, counted from when the event was sent —
    // never earlier than the booking row's own timestamp, so by the time this
    // wakes the booking is past its deadline by the stored rule as well.
    const lapse = requestedAt + REQUEST_EXPIRY_HOURS * HOUR;
    const deadline = Number.isFinite(sessionAt) ? Math.min(lapse, sessionAt) : lapse;
    const finalCall = sessionAt - FINAL_CALL_BEFORE_SESSION;

    for (let i = 0; i < REMINDER_HOURS.length; i++) {
      const due = requestedAt + REMINDER_HOURS[i] * HOUR;
      const collapsed = due >= finalCall;
      const at = collapsed ? Math.max(requestedAt + HOUR / 2, finalCall) : due;
      // No time left for this reminder before the request lapses.
      if (at >= deadline) break;

      await step.sleepUntil(`wait-${i}`, new Date(at));
      const outcome = await step.run(`remind-${i}`, () =>
        remindPendingBooking({
          bookingId,
          scheduledDate,
          scheduledTime,
          escalate: i >= ESCALATE_FROM || collapsed,
          hoursWaiting: Math.max(1, Math.round((at - requestedAt) / HOUR)),
          plannedAt: at,
          deadline,
        })
      );
      if (outcome.stop) return outcome;
      if (collapsed) break;
    }

    await step.sleepUntil("wait-deadline", new Date(deadline));
    return await step.run("expire", () =>
      expireBookingRequest({ bookingId, expect: { scheduledDate, scheduledTime } })
    );
  }
);

/**
 * The safety net for `bookingApprovalReminders`: every half hour, expire any
 * request past its deadline that its own run didn't — the run was lost, or the
 * booking was made while Inngest wasn't wired up. One step per booking, so a
 * failure retries alone; the claim inside `expireBookingRequest` makes a run
 * and the sweep reaching the same booking harmless.
 */
export const expireStaleBookingRequests = inngest.createFunction(
  { id: "expire-stale-booking-requests", name: "Expire booking requests unanswered for 24h" },
  { cron: "*/30 * * * *" },
  async ({ step }) => {
    const ids = await step.run("find-overdue", () => findOverdueRequestIds());
    let expired = 0;
    for (const bookingId of ids) {
      const outcome = await step.run(`expire-${bookingId}`, () =>
        expireBookingRequest({ bookingId })
      );
      if (outcome.expired) expired++;
    }
    return { checked: ids.length, expired };
  }
);
