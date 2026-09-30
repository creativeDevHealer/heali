"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { settleCanceledBooking } from "@/lib/payments/settle-cancellation";
import { sendEmail } from "@/lib/email/client";
import { localeForUser } from "@/lib/email/locale";
import { bookingCanceledEmail } from "@/lib/email/templates";
import { lateCancellationPatientEmail } from "@/lib/email/lifecycle-templates";
import { removeBookingFromTherapistCalendar } from "@/lib/google/events";
import { inngest } from "@/lib/inngest/client";
import { getLocale, getTranslations } from "next-intl/server";
import { TAXONOMY_NAME_COLUMNS, localisedNameMap } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { israelWallClockToUtc } from "@/lib/availability/app-time";
import { checkSessionSlot, patientHasOverlap } from "@/lib/availability/schedule";
import { sessionMinutes } from "@/lib/availability/duration";
import { clinicLocation } from "@/lib/utils/calendar-link";
import type { BookingMinor } from "@/lib/bookings/minor";
import {
  FREE_CANCELLATION_HOURS,
  deriveLifecycleLabel,
  type LifecycleLabel,
} from "@/lib/bookings/lifecycle";
import { israelDateTime, requestDeadlineFor } from "@/lib/bookings/request-expiry";
import { loadBookingParties, notifyAdmins } from "@/lib/bookings/notify";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface CancelResult extends ActionResult {
  /**
   * Terms §10.2 — the cancellation would now be charged in full, and the patient
   * hasn't agreed to that. The dialog turns into the late-cancellation warning.
   */
  requiresLateConfirmation?: boolean;
}

export interface BookingItem {
  id: string;
  practitionerId: string;
  /** users.id of the practitioner — needed to open a conversation (#53) */
  practitionerUserId: string;
  orderNumber: string;
  practitionerName: string;
  practitionerImage: string;
  /** PRD §9.4 — the treatment type this booking is for, not the therapist's first one. */
  domain: string;
  scheduledDate: string;
  scheduledTime: string;
  /**
   * PRD §9.4 — where the session is: the therapist's clinic address, or their
   * city when they have none. Waze and the calendar event both use it.
   */
  location: string;
  /** Terms §4 — the length snapshotted when the booking was made. */
  durationMinutes: number;
  /** Terms §4 — set when the treatment is for a minor. */
  minor: BookingMinor | null;
  /** Terms §11.1 — booked at a spa, whose terms the patient accepted. */
  atSpa: boolean;
  /** What was paid in money (after any wallet credit); 0 for a package session. */
  price: number;
  /** Wallet credit put towards this booking, on top of `price`. */
  appliedCredit: number;
  status: string;
  /**
   * Terms §10 — the patient may cancel until the session starts. Computed on
   * the server so the UI and the guard in cancelBooking agree.
   */
  canCancel: boolean;
  /**
   * Terms §10.2 — cancelling now is a late cancellation: a confirmed session
   * inside its last 24 hours, charged in full or its package session spent.
   * (#51 used to forbid it outright.)
   */
  lateCancel: boolean;
  /** Paid from a package rather than with money. */
  usesPackage: boolean;
  /** #52 — booked but not yet confirmed by the practitioner. */
  isPendingApproval: boolean;
  /**
   * Terms §5.2 — when a request still waiting on the therapist lapses (Israel
   * date and HH:MM), so the patient knows how long they could be waiting.
   */
  approvalDeadline: { date: string; time: string } | null;
  /** The request lapsed, the session was cancelled late, recorded as a no-show… */
  lifecycle: LifecycleLabel | null;
  /** The booked treatment type — the discovery link for "find another therapist". */
  bookingDomainId: string;
  /**
   * #50 — a move is allowed once, and only while >24h remain. Mirrors the
   * guards in rescheduleBooking so the button can't offer what the server
   * would refuse.
   */
  canReschedule: boolean;
  /**
   * Wallet credit this booking produced when it was cancelled or declined —
   * 0 when none was issued (never charged, refunded to the card, or paid from
   * a package). The cancelled tab used to show the booking price regardless.
   */
  creditAmount: number;
}

export async function fetchMyBookings(): Promise<{
  active: BookingItem[];
  completed: BookingItem[];
  canceled: BookingItem[];
}> {
  const locale = (await getLocale()) as Locale;
  const supabase = await createClient();
  const admin = createAdminClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { active: [], completed: [], canceled: [] };

  const { data: bookings } = await admin
    .from("bookings")
    .select(`
      id,
      scheduled_date,
      scheduled_time,
      status,
      price_at_booking,
      rescheduled_at,
      created_at,
      domain_id,
      practitioner_id,
      patient_package_id,
      applied_credit_amount,
      duration_minutes,
      for_minor,
      minor_name,
      minor_age,
      guardian_name,
      spa_terms_accepted_at,
      expired_at,
      late_canceled_at,
      practitioner_canceled_at,
      outcome_report,
      outcome_review_status,
      practitioner_profiles!inner (
        user_id,
        city,
        clinic_addresses,
        profile_photo_url,
        users!inner (
          full_name
        )
      )
    `)
    .eq("patient_id", user.id)
    .order("scheduled_date", { ascending: false });

  if (!bookings) return { active: [], completed: [], canceled: [] };

  // PRD §9.4 — the treatment type the booking was made for. It used to be the
  // therapist's first domain, which is wrong for anyone offering several.
  const allDomainIds = [
    ...new Set(
      bookings
        .map((b: Record<string, unknown>) => b.domain_id as string | null)
        .filter((id): id is string => Boolean(id))
    ),
  ];

  let domainMap = new Map<string, string>();
  if (allDomainIds.length > 0) {
    const { data: domains } = await supabase
      .from("treatment_domains")
      .select(TAXONOMY_NAME_COLUMNS)
      .in("id", allDomainIds);
    // The treatment type is shown to the patient, so it follows their language
    // and falls back to the Hebrew name when no English one exists.
    domainMap = localisedNameMap(domains, locale);
  }

  const isEnded = (b: Record<string, unknown>) =>
    ["canceled", "declined"].includes(b.status as string);
  const endedIds = bookings.filter(isEnded).map((b: Record<string, unknown>) => b.id as string);
  const creditByBooking = new Map<string, number>();
  if (endedIds.length > 0) {
    const { data: credits } = await admin
      .from("credits")
      .select("source_booking_id, amount")
      .in("source_booking_id", endedIds);
    for (const c of credits ?? []) {
      const id = c.source_booking_id as string;
      creditByBooking.set(id, (creditByBooking.get(id) ?? 0) + Number(c.amount));
    }
  }

  /** Hours from now until the booking starts; negative once it's past. */
  const hoursUntil = (b: Record<string, unknown>) => {
    const at = israelWallClockToUtc(b.scheduled_date as string, b.scheduled_time as string);
    return (at - Date.now()) / (1000 * 60 * 60);
  };

  // How a booking ended is the patient's business; a therapist's report still
  // under review, or one an admin turned down, is not shown to them.
  const patientLifecycle = (b: Record<string, unknown>): LifecycleLabel | null => {
    const label = deriveLifecycleLabel({
      expiredAt: b.expired_at as string | null,
      lateCanceledAt: b.late_canceled_at as string | null,
      practitionerCanceledAt: b.practitioner_canceled_at as string | null,
      outcomeReport: b.outcome_report as string | null,
      outcomeReviewStatus: b.outcome_review_status as string | null,
    });
    return label === "report_pending" || label === "report_rejected" ? null : label;
  };

  const mapBooking = (b: Record<string, unknown>): BookingItem => {
    const profile = b.practitioner_profiles as Record<string, unknown>;
    const practUser = profile?.users as { full_name: string };
    const isPendingApproval =
      b.status === "requested" || b.status === "pending_practitioner_approval";
    const hours = hoursUntil(b);
    const usesPackage = Boolean(b.patient_package_id);

    return {
      id: b.id as string,
      practitionerId: (b.practitioner_id as string) ?? "",
      practitionerUserId: (profile?.user_id as string) ?? "",
      orderNumber: (b.id as string).slice(0, 8).toUpperCase(),
      practitionerName: practUser?.full_name ?? "",
      practitionerImage: (profile?.profile_photo_url as string) ?? "",
      domain: domainMap.get(b.domain_id as string) ?? "",
      scheduledDate: b.scheduled_date as string,
      scheduledTime: String(b.scheduled_time).slice(0, 5),
      location: clinicLocation(profile ?? {}),
      durationMinutes: sessionMinutes(b.duration_minutes),
      minor: b.for_minor
        ? {
            name: (b.minor_name as string) ?? "",
            age: Number(b.minor_age),
            guardianName: (b.guardian_name as string) ?? "",
          }
        : null,
      atSpa: Boolean(b.spa_terms_accepted_at),
      // A package session stores the list price for the therapist's pay, but
      // the patient paid nothing for it — showing "₪300 paid" was wrong.
      price: usesPackage ? 0 : Number(b.price_at_booking),
      appliedCredit: Number(b.applied_credit_amount) || 0,
      status: b.status as string,
      canCancel: hours > 0,
      // Only a session the therapist confirmed is charged for a late
      // cancellation; withdrawing a request still waiting on them never is.
      lateCancel: b.status === "confirmed" && hours > 0 && hours < FREE_CANCELLATION_HOURS,
      usesPackage,
      canReschedule: hours > FREE_CANCELLATION_HOURS && !b.rescheduled_at,
      isPendingApproval,
      approvalDeadline: isPendingApproval
        ? israelDateTime(
            requestDeadlineFor({
              created_at: b.created_at as string,
              rescheduled_at: (b.rescheduled_at as string | null) ?? null,
              scheduled_date: b.scheduled_date as string,
              scheduled_time: b.scheduled_time as string,
            })
          )
        : null,
      lifecycle: patientLifecycle(b),
      bookingDomainId: (b.domain_id as string) ?? "",
      creditAmount: creditByBooking.get(b.id as string) ?? 0,
    };
  };

  const active = bookings
    .filter((b: Record<string, unknown>) => ["requested", "pending_practitioner_approval", "confirmed"].includes(b.status as string))
    .map(mapBooking);

  const completed = bookings
    .filter((b: Record<string, unknown>) => b.status === "completed")
    .map(mapBooking);

  const canceled = bookings.filter(isEnded).map(mapBooking);

  return { active, completed, canceled };
}

export async function cancelBooking(
  bookingId: string,
  reason?: string,
  options?: {
    /** The patient saw the late-cancellation warning and agreed to be charged. */
    acceptLateCharge?: boolean;
  }
): Promise<CancelResult> {
  const t = await getTranslations("actionErrors");
  const tLife = await getTranslations("bookingLifecycle.errors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  // Fetch booking to validate + use payment info for refund routing
  const { data: booking } = await supabase
    .from("bookings")
    .select("id, patient_id, practitioner_id, scheduled_date, scheduled_time, price_at_booking, status, payment_status, payment_transaction_id, patient_package_id")
    .eq("id", bookingId)
    .single();

  if (!booking) return { success: false, error: t("bookingNotFound") };
  if (booking.patient_id !== user.id) return { success: false, error: t("noPermission") };
  if (!["requested", "pending_practitioner_approval", "confirmed"].includes(booking.status)) {
    return { success: false, error: t("bookingNotCancelable") };
  }

  // Policy — Terms of Use §10, 16.09.2026:
  //   ≥24h before the treatment → free; whatever was charged comes back, to the
  //     card when there is a transaction to reverse and to the wallet otherwise
  //     (see settleCanceledBooking)
  //   <24h before a CONFIRMED treatment → still allowed, but charged in full:
  //     nothing comes back, a package session stays spent, and the therapist is
  //     paid once an admin approves the late-cancel report (Agreement §8.2)
  //   a request the therapist hasn't confirmed can be withdrawn free until the
  //     session starts — there's no booking yet to cancel late (Terms §5.1)
  //   once the session has started it can't be cancelled; what happened is the
  //     therapist's to report
  const scheduledAt = israelWallClockToUtc(booking.scheduled_date, booking.scheduled_time);
  const hoursUntil = (scheduledAt - Date.now()) / (1000 * 60 * 60);
  if (hoursUntil <= 0) return { success: false, error: tLife("cancelAfterStart") };
  const isLate = booking.status === "confirmed" && hoursUntil < FREE_CANCELLATION_HOURS;

  // The dialog asks for agreement before it sends this, but a page left open
  // past the 24-hour mark still holds the free-cancellation wording — so the
  // charge is agreed to here, not assumed.
  if (isLate && !options?.acceptLateCharge) {
    return {
      success: false,
      error: tLife("lateCancelNeedsConfirmation"),
      requiresLateConfirmation: true,
    };
  }
  const cancellationReason = (reason ?? "").trim().slice(0, 1000);

  if (isLate) return lateCancelBooking({ booking, reason: cancellationReason });

  // Whether money was taken is a question about the payment status alone — the
  // transaction id only decides how it comes back. Requiring it here meant a
  // booking charged with CardCom off (no transaction recorded) was cancelled
  // with neither a refund nor a credit.
  const wasCharged = booking.payment_status === "charged";

  // Claim first, money second — conditioning the update on the booking still
  // being cancelable makes the settlement below exactly-once, and means a crash
  // mid-flight can never leave money returned on a booking that is still live.
  //
  // Conditioned on the status that was read, too: a request the therapist
  // confirms in the same instant may have just become a late cancellation, and
  // must not be cancelled for free on the strength of the earlier read.
  //
  // Service role — booking status is the server's to write (see
  // db/migrations/2026-10-security.sql); the ownership check above still
  // decides, and the patient filter repeats it on the write itself.
  const { data: claimed, error: cancelError } = await createAdminClient()
    .from("bookings")
    .update({
      status: "canceled",
      cancellation_reason: cancellationReason,
      updated_at: new Date().toISOString(),
    })
    .eq("id", bookingId)
    .eq("patient_id", user.id)
    .eq("status", booking.status)
    .select("id");
  if (cancelError) return { success: false, error: t("bookingCancelFailed") };
  if (!claimed || claimed.length === 0) {
    return { success: false, error: t("bookingNotCancelable") };
  }

  const newPaymentStatus = await settleCanceledBooking({
    bookingId,
    patientId: user.id,
    // #51 — a package-paid session goes back to the package it came from.
    patientPackageId: (booking.patient_package_id as string | null) ?? null,
    priceAtBooking: booking.price_at_booking,
    amount: Number(booking.price_at_booking),
    transactionId: booking.payment_transaction_id ?? null,
    wasCharged,
    currentPaymentStatus: booking.payment_status,
  });

  // Off the therapist's Google Calendar, if it was on it.
  await removeBookingFromTherapistCalendar(bookingId);

  // Best-effort: send the patient a cancellation confirmation. Failure here
  // doesn't block the cancel (already committed).
  try {
    const { data: patientUser } = await supabase
      .from("users")
      .select("full_name, email")
      .eq("id", user.id)
      .single();

    if (patientUser?.email) {
      const refundDestination: "wallet" | "card" | "none" =
        newPaymentStatus === "credited"
          ? "wallet"
          : newPaymentStatus === "refunded"
            ? "card"
            : "none";
      const refundedAmount = refundDestination === "none" ? 0 : Number(booking.price_at_booking);
      const { subject, html } = bookingCanceledEmail({
        patientName: patientUser.full_name ?? "",
        amount: refundedAmount,
        refundDestination,
        locale: await localeForUser(booking.patient_id as string),
      });
      await sendEmail({ to: patientUser.email, subject, html });
    }
  } catch (err) {
    console.error("[cancelBooking] confirmation email failed:", err);
  }

  await notifyTherapistOfPatientCancel({
    bookingId,
    patientId: user.id,
    practitionerId: booking.practitioner_id as string,
    scheduledDate: booking.scheduled_date as string,
    scheduledTime: String(booking.scheduled_time).slice(0, 5),
    late: false,
  });

  return { success: true };
}

/**
 * Terms §10.2 — a confirmed session cancelled inside its last 24 hours.
 *
 * Nothing is settled: the charge stands, a package session stays spent and
 * wallet credit put towards it isn't returned. The booking still leaves the
 * therapist's calendar (the slot can be booked again), and it files its own
 * 'late_cancel' outcome report so the therapist is paid for the session once
 * an admin approves it (Agreement §8.2).
 *
 * Written through the service-role client: the lifecycle columns are closed to
 * signed-in users at the database. The caller has checked ownership.
 */
async function lateCancelBooking(args: {
  booking: Record<string, unknown>;
  reason: string;
}): Promise<CancelResult> {
  const { booking, reason } = args;
  const t = await getTranslations("actionErrors");
  const bookingId = booking.id as string;
  const admin = createAdminClient();

  const now = new Date().toISOString();
  const { data: claimed, error } = await admin
    .from("bookings")
    .update({
      status: "canceled",
      cancellation_reason: reason,
      late_canceled_at: now,
      outcome_report: "late_cancel",
      outcome_reported_at: now,
      outcome_review_status: "pending",
      updated_at: now,
    })
    .eq("id", bookingId)
    .eq("patient_id", booking.patient_id as string)
    .eq("status", "confirmed")
    .select("id");
  if (error) return { success: false, error: t("bookingCancelFailed") };
  if (!claimed || claimed.length === 0) return { success: false, error: t("bookingNotCancelable") };

  if (booking.payment_status !== "charged" && booking.payment_status !== "paid") {
    // A confirmed session is charged (or package-paid) at approval, so this
    // shouldn't happen; if it does, the admin reviewing the report sees it.
    console.warn("[lateCancelBooking] late cancellation of an unpaid booking:", {
      bookingId,
      paymentStatus: booking.payment_status,
    });
  }

  await removeBookingFromTherapistCalendar(bookingId);

  const scheduledDate = booking.scheduled_date as string;
  const scheduledTime = String(booking.scheduled_time).slice(0, 5);
  try {
    const parties = await loadBookingParties(
      booking.patient_id as string,
      booking.practitioner_id as string
    );
    if (parties.patient.email) {
      const { subject, html } = await lateCancellationPatientEmail({
        patientName: parties.patient.name,
        practitionerName: parties.practitioner.name,
        date: scheduledDate,
        time: scheduledTime,
        paidWithPackage: Boolean(booking.patient_package_id),
        amount: Number(booking.price_at_booking) || 0,
        locale: await localeForUser(booking.patient_id as string),
      });
      await sendEmail({ to: parties.patient.email, subject, html });
    }
    // The report waits in the admins' queue.
    await notifyAdmins("outcome_report_submitted", {
      bookingId,
      kind: "late_cancel",
      practitionerId: booking.practitioner_id,
      practitionerName: parties.practitioner.name,
      patientName: parties.patient.name,
      scheduledDate,
      scheduledTime,
    });
  } catch (err) {
    console.error("[lateCancelBooking] notification failed:", err);
  }

  await notifyTherapistOfPatientCancel({
    bookingId,
    patientId: booking.patient_id as string,
    practitionerId: booking.practitioner_id as string,
    scheduledDate,
    scheduledTime,
    late: true,
  });

  return { success: true };
}

/**
 * The therapist hears about a patient's cancellation in the app — the slot is
 * theirs to fill again, and a late one is still paid once approved.
 */
async function notifyTherapistOfPatientCancel(args: {
  bookingId: string;
  patientId: string;
  practitionerId: string;
  scheduledDate: string;
  scheduledTime: string;
  late: boolean;
}) {
  try {
    const parties = await loadBookingParties(args.patientId, args.practitionerId);
    if (!parties.practitioner.userId) return;
    await createAdminClient().from("notifications").insert({
      user_id: parties.practitioner.userId,
      type: "booking_canceled_by_patient",
      payload: {
        bookingId: args.bookingId,
        patientName: parties.patient.name,
        scheduledDate: args.scheduledDate,
        scheduledTime: args.scheduledTime,
        late: args.late,
      },
    });
  } catch (err) {
    console.error("[cancelBooking] therapist notification failed:", err);
  }
}

/**
 * Move an existing appointment to a new slot — patient notes #50.
 *
 * This is deliberately NOT "cancel and rebook": the booking keeps its id, its
 * price and its payment, so the patient is never charged twice. What changes is
 * the date/time, and the status drops back to awaiting the practitioner —
 * "same flow as first treatment", as the note puts it.
 *
 * Three rules, all enforced here rather than trusted from the UI:
 *   - only once per booking (`rescheduled_at`)
 *   - only while more than 24h remain before the CURRENT slot
 *   - the target slot must be free, and not in the past
 */
export async function rescheduleBooking(
  bookingId: string,
  newDate: string,
  newTime: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const admin = createAdminClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const { data: booking } = await admin
    .from("bookings")
    .select(
      "id, patient_id, practitioner_id, scheduled_date, scheduled_time, status, rescheduled_at, duration_minutes, for_minor, minor_name"
    )
    .eq("id", bookingId)
    .single();

  if (!booking || booking.patient_id !== user.id) {
    return { success: false, error: t("bookingNotFound") };
  }
  if (!["requested", "pending_practitioner_approval", "confirmed"].includes(booking.status)) {
    return { success: false, error: t("rescheduleNotAllowedForBooking") };
  }
  if (booking.rescheduled_at) {
    return { success: false, error: t("rescheduleOnlyOnce") };
  }

  // Israel wall-clock values; the server clock is UTC.
  const currentAt = israelWallClockToUtc(booking.scheduled_date, booking.scheduled_time);
  const hoursUntil = (currentAt - Date.now()) / (1000 * 60 * 60);
  if (hoursUntil < 24) {
    return {
      success: false,
      error: t("rescheduleWithin24h"),
    };
  }

  const targetAt = israelWallClockToUtc(newDate, newTime);
  if (Number.isNaN(targetAt) || targetAt <= Date.now()) {
    return { success: false, error: t("invalidSelectedSlot") };
  }

  // The same checks the initial booking gets (#30, #32), with the session's
  // real length: inside working hours, not blocked or busy, and not
  // overlapping another session — the therapist's or this patient's.
  const minutes = sessionMinutes(booking.duration_minutes);
  const slotProblem = await checkSessionSlot(
    booking.practitioner_id,
    newDate,
    newTime,
    minutes,
    { excludeBookingId: bookingId }
  );
  if (slotProblem) {
    const tOptions = await getTranslations("bookingOptions");
    return {
      success: false,
      error:
        slotProblem === "overlap"
          ? t("slotJustTaken")
          : slotProblem === "past" || slotProblem === "invalid"
            ? t("invalidSelectedSlot")
            : tOptions("slotUnavailable"),
    };
  }

  const ownClash = await patientHasOverlap(user.id, newDate, newTime, minutes, {
    minorName: booking.for_minor ? booking.minor_name : null,
    excludeBookingId: bookingId,
  });
  if (ownClash) {
    return { success: false, error: t("patientSlotClash") };
  }

  const { error } = await admin
    .from("bookings")
    .update({
      scheduled_date: newDate,
      scheduled_time: newTime,
      // Back through approval, exactly like a fresh booking (#50, #52).
      status: "pending_practitioner_approval",
      rescheduled_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", bookingId);

  if (error) {
    // Same race as #30 — the partial unique index is the real arbiter.
    if (error.code === "23505") {
      return { success: false, error: t("slotJustTaken") };
    }
    console.error("[rescheduleBooking] update failed:", error);
    return { success: false, error: t("rescheduleFailed") };
  }

  // Back to pending, so the old slot comes off the therapist's Google
  // Calendar; the new one is added when they approve it.
  await removeBookingFromTherapistCalendar(bookingId);

  // It waits for the therapist again, so the approval reminders start over
  // for the new time. No-op without INNGEST_EVENT_KEY.
  try {
    await inngest.send({
      name: "booking/awaiting-approval",
      data: { bookingId, scheduledDate: newDate, scheduledTime: newTime },
    });
  } catch (err) {
    console.error("[rescheduleBooking] inngest send failed:", err);
  }

  return { success: true };
}
