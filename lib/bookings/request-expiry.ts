import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { appliedCreditOf, settleCanceledBooking } from "@/lib/payments/settle-cancellation";
import { removeBookingFromTherapistCalendar } from "@/lib/google/events";
import { appNow, israelWallClockToUtc } from "@/lib/availability/app-time";
import { APP_TIME_ZONE } from "@/lib/google/calendar";
import { sendEmail } from "@/lib/email/client";
import { localeForUser } from "@/lib/email/locale";
import { requestExpiredPatientEmail } from "@/lib/email/lifecycle-templates";
import { publicSiteUrl } from "@/lib/site-url";
import {
  AWAITING_APPROVAL_STATUSES,
  BOOKING_EXPIRED_REASON,
  REQUEST_EXPIRY_HOURS,
  requestDeadlineMs,
} from "./lifecycle";
import { loadBookingParties, notifyAdmins } from "./notify";

/**
 * Terms §5.2–5.3 / Therapist Agreement §4.3 — a request the therapist neither
 * approves nor declines within 24 hours lapses.
 *
 * It is settled exactly like a declined one (see `declineBooking`): a card that
 * was only tokenized is never charged, anything that was charged comes back, a
 * package session returns to its package and spent wallet credit returns to
 * the wallet. It is never approved on the therapist's behalf (client,
 * 2026-09-11).
 *
 * Two callers: the per-booking Inngest run that reminds the therapist and then
 * expires the request at its deadline, and the hourly sweep that catches any
 * request that run missed. Both may reach the same booking; the conditional
 * claim below lets exactly one of them through.
 */

/** Inngest wakes at, not before, the time asked — this only absorbs clock drift. */
const CLOCK_TOLERANCE_MS = 60 * 1000;

const HOUR = 60 * 60 * 1000;

interface DeadlineFields {
  created_at: string;
  rescheduled_at?: string | null;
  scheduled_date: string;
  scheduled_time: string;
}

/** The instant a waiting request lapses (UTC ms). See `requestDeadlineMs`. */
export function requestDeadlineFor(booking: DeadlineFields): number {
  return requestDeadlineMs({
    createdAt: booking.created_at,
    rescheduledAt: booking.rescheduled_at ?? null,
    sessionAtMs: israelWallClockToUtc(
      booking.scheduled_date,
      String(booking.scheduled_time).slice(0, 5)
    ),
  });
}

/** Whether a waiting request is past its deadline. */
export function isRequestOverdue(booking: DeadlineFields): boolean {
  return Date.now() >= requestDeadlineFor(booking) - CLOCK_TOLERANCE_MS;
}

/** A UTC instant as an Israel wall-clock date ("2026-10-05") and time ("14:30"). */
export function israelDateTime(ms: number): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: APP_TIME_ZONE,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

export interface ExpiryOutcome {
  expired: boolean;
  reason?: string;
}

/**
 * Expire one request, if it is still waiting and past its deadline.
 *
 * `expect` is the date and time the caller's run was started for. A reschedule
 * starts a run of its own for the new time, so a run holding the old one stops
 * rather than expiring a request it no longer owns.
 *
 * Throws only when the claim itself can't be written, so an Inngest step
 * retries it; everything after the claim is best-effort and logged.
 */
export async function expireBookingRequest(args: {
  bookingId: string;
  expect?: { scheduledDate: string; scheduledTime: string };
}): Promise<ExpiryOutcome> {
  const { bookingId, expect } = args;
  const admin = createAdminClient();

  const { data: booking } = await admin
    .from("bookings")
    .select(
      "id, status, patient_id, practitioner_id, domain_id, scheduled_date, scheduled_time, created_at, rescheduled_at, price_at_booking, payment_status, payment_transaction_id, patient_package_id"
    )
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking) return { expired: false, reason: "booking not found" };

  // Approved, declined or cancelled in the meantime — never touch it.
  if (!(AWAITING_APPROVAL_STATUSES as readonly string[]).includes(booking.status as string)) {
    return { expired: false, reason: `status is ${booking.status}` };
  }
  const time = String(booking.scheduled_time).slice(0, 5);
  if (
    expect &&
    (booking.scheduled_date !== expect.scheduledDate || time !== expect.scheduledTime.slice(0, 5))
  ) {
    return { expired: false, reason: "rescheduled" };
  }
  if (!isRequestOverdue(booking as DeadlineFields)) {
    return { expired: false, reason: "not yet due" };
  }

  // Claim first, money second — the same order as a decline. Conditioning on
  // the status AND the slot means a therapist approving, or the patient moving
  // the booking, in the same instant wins cleanly: this updates nothing.
  const now = new Date().toISOString();
  const { data: claimed, error } = await admin
    .from("bookings")
    .update({
      status: "canceled",
      expired_at: now,
      cancellation_reason: BOOKING_EXPIRED_REASON,
      updated_at: now,
    })
    .eq("id", bookingId)
    .in("status", [...AWAITING_APPROVAL_STATUSES])
    .eq("scheduled_date", booking.scheduled_date)
    .eq("scheduled_time", booking.scheduled_time)
    .select("id");
  if (error) throw new Error(`[expireBookingRequest] claim failed: ${error.message}`);
  if (!claimed || claimed.length === 0) return { expired: false, reason: "answered meanwhile" };

  const creditRestored = await appliedCreditOf(bookingId);
  const amount = Number(booking.price_at_booking) || 0;
  const paymentStatus = await settleCanceledBooking({
    bookingId,
    patientId: booking.patient_id as string,
    patientPackageId: (booking.patient_package_id as string | null) ?? null,
    priceAtBooking: booking.price_at_booking,
    amount,
    transactionId: (booking.payment_transaction_id as string | null) ?? null,
    wasCharged: booking.payment_status === "charged",
    currentPaymentStatus: booking.payment_status as string,
  });

  // A request isn't on the therapist's calendar, but one that was confirmed and
  // then moved came off it only when it was moved — this is a no-op otherwise.
  await removeBookingFromTherapistCalendar(bookingId);

  try {
    await notifyRequestExpired({
      bookingId,
      patientId: booking.patient_id as string,
      practitionerId: booking.practitioner_id as string,
      domainId: (booking.domain_id as string | null) ?? null,
      scheduledDate: booking.scheduled_date as string,
      scheduledTime: time,
      money: {
        paymentStatus,
        amount,
        packageSessionReturned: Boolean(booking.patient_package_id),
        creditRestored,
      },
    });
  } catch (err) {
    console.error("[expireBookingRequest] notification failed:", err, { bookingId });
  }

  return { expired: true };
}

/**
 * The patient by email and in the app — with a way to find someone else — and
 * the therapist and the Heali team in the app.
 */
async function notifyRequestExpired(args: {
  bookingId: string;
  patientId: string;
  practitionerId: string;
  domainId: string | null;
  scheduledDate: string;
  scheduledTime: string;
  money: Parameters<typeof requestExpiredPatientEmail>[0]["money"];
}) {
  const admin = createAdminClient();
  const parties = await loadBookingParties(args.patientId, args.practitionerId);
  const discoveryPath = args.domainId ? `/discovery?domainId=${args.domainId}` : "/discovery";
  const base = {
    bookingId: args.bookingId,
    scheduledDate: args.scheduledDate,
    scheduledTime: args.scheduledTime,
  };

  await admin.from("notifications").insert([
    {
      user_id: args.patientId,
      type: "booking_expired",
      payload: { ...base, practitionerName: parties.practitioner.name, discoveryPath },
    },
    ...(parties.practitioner.userId
      ? [
          {
            user_id: parties.practitioner.userId,
            type: "booking_expired_practitioner",
            payload: { ...base, patientName: parties.patient.name },
          },
        ]
      : []),
  ]);

  await notifyAdmins("booking_expired_admin", {
    ...base,
    practitionerId: args.practitionerId,
    practitionerName: parties.practitioner.name,
    patientName: parties.patient.name,
  });

  if (parties.patient.email) {
    const { subject, html } = await requestExpiredPatientEmail({
      patientName: parties.patient.name,
      practitionerName: parties.practitioner.name,
      date: args.scheduledDate,
      time: args.scheduledTime,
      money: args.money,
      discoveryUrl: `${publicSiteUrl()}${discoveryPath}`,
      locale: await localeForUser(args.patientId),
    });
    await sendEmail({ to: parties.patient.email, subject, html });
  }
}

/**
 * Requests past their deadline that nothing has expired yet — the safety net
 * for a per-booking run that was lost (Inngest down, a deploy mid-sleep, a
 * booking created while INNGEST_EVENT_KEY was unset).
 *
 * The query is deliberately wider than the rule — anything created more than
 * 24 hours ago, or whose session is today or earlier — and the precise
 * deadline (which also counts a reschedule as a fresh request) is applied here.
 */
export async function findOverdueRequestIds(limit = 200): Promise<string[]> {
  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - REQUEST_EXPIRY_HOURS * HOUR).toISOString();
  const today = appNow().date;
  const { data, error } = await admin
    .from("bookings")
    .select("id, created_at, rescheduled_at, scheduled_date, scheduled_time")
    .in("status", [...AWAITING_APPROVAL_STATUSES])
    .or(`created_at.lt."${cutoff}",scheduled_date.lte.${today}`)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`[findOverdueRequestIds] ${error.message}`);
  return (data ?? [])
    .filter((b) => isRequestOverdue(b as DeadlineFields))
    .map((b) => b.id as string);
}
