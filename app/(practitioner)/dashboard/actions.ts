"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCardcomEnabled, chargeToken, refundTransaction } from "@/lib/payments/cardcom";
import { sendEmail } from "@/lib/email/client";
import { bookingConfirmedEmail, bookingDeclinedEmail } from "@/lib/email/templates";
import { practitionerCanceledPatientEmail } from "@/lib/email/lifecycle-templates";
import { appliedCreditOf, settleCanceledBooking } from "@/lib/payments/settle-cancellation";
import {
  addBookingToTherapistCalendar,
  removeBookingFromTherapistCalendar,
} from "@/lib/google/events";
import { israelWallClockToUtc } from "@/lib/availability/app-time";
import {
  deriveLifecycleLabel,
  THERAPIST_REPORTS,
  type LifecycleLabel,
  type TherapistReport,
} from "@/lib/bookings/lifecycle";
import { expireBookingRequest, isRequestOverdue } from "@/lib/bookings/request-expiry";
import { suggestAlternativePractitioners } from "@/lib/bookings/alternatives";
import { loadBookingParties, notifyAdmins } from "@/lib/bookings/notify";
import { publicSiteUrl } from "@/lib/site-url";
import { generateGoogleCalendarLink } from "@/lib/utils/calendar-link";
import { fetchBookingExtras } from "@/lib/bookings/booking-extras";
import type { BookingMinor } from "@/lib/bookings/minor";
import { deriveBookingStatus, type DisplayBookingStatus } from "@/lib/bookings/derive-status";
import { getLocale, getTranslations } from "next-intl/server";
import { localeForUser } from "@/lib/email/locale";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  localisedNameMap,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";

export interface DashboardStats {
  totalClosed: number;
  totalActive: number;
  totalPatients: number;
  totalRevenue: number;
}

export interface RecentBooking {
  id: string;
  patientName: string;
  patientImage: string;
  domain: string;
  scheduledDate: string;
  /** HH:MM, Israel time. */
  scheduledTime: string;
  status: DisplayBookingStatus;
  price: number;
  /**
   * What the plain status doesn't say — the request lapsed, the patient cancelled
   * late, a report is under review… Shown as a second badge. See
   * `deriveLifecycleLabel`.
   */
  lifecycle: LifecycleLabel | null;
  /**
   * Terms §6.2 / Agreement §7.2, §8.2 — a confirmed session whose time has come
   * with no QR scan and nothing reported yet. Mirrors the guard in
   * `reportBookingOutcome`.
   */
  canReportOutcome: boolean;
  /** Agreement §4.4 — a confirmed session that hasn't started. Mirrors `practitionerCancelBooking`. */
  canCancel: boolean;
  /** Terms §4 — the session length snapshotted at booking. */
  durationMinutes?: number;
  /** Terms §4 — set when a parent/guardian booked the session for a minor. */
  minor?: BookingMinor | null;
}

const EMPTY_STATS: DashboardStats = { totalClosed: 0, totalActive: 0, totalPatients: 0, totalRevenue: 0 };

export async function fetchDashboardData(): Promise<{
  stats: DashboardStats;
  recentBookings: RecentBooking[];
  /**
   * Past confirmed sessions the QR didn't verify and the therapist hasn't
   * reported on — listed separately because the recent-bookings table only
   * holds the latest ten, which a busy week of future bookings pushes them out of.
   */
  awaitingReport: RecentBooking[];
  practitionerName: string;
}> {
  const tLabels = await getTranslations("actionLabels");
  const locale = (await getLocale()) as Locale;
  const supabase = await createClient();
  const admin = createAdminClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { stats: EMPTY_STATS, recentBookings: [], awaitingReport: [], practitionerName: "" };

  // Get user name
  const { data: userData } = await supabase.from("users").select("full_name").eq("id", user.id).single();

  // Get practitioner profile
  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();

  if (!profile) return { stats: EMPTY_STATS, recentBookings: [], awaitingReport: [], practitionerName: userData?.full_name ?? "" };

  // Fetch all bookings for this practitioner
  const { data: bookings } = await admin
    .from("bookings")
    .select(`
      id,
      patient_id,
      scheduled_date,
      scheduled_time,
      status,
      qr_scanned_at,
      price_at_booking,
      domain_id,
      expired_at,
      late_canceled_at,
      practitioner_canceled_at,
      outcome_report,
      outcome_review_status,
      users!patient_id (
        full_name
      )
    `)
    .eq("practitioner_id", profile.id)
    .order("scheduled_date", { ascending: false });

  const allBookings = bookings ?? [];

  // Compute stats
  const active = allBookings.filter((b: Record<string, unknown>) =>
    ["requested", "pending_practitioner_approval", "confirmed"].includes(b.status as string)
  );
  const closed = allBookings.filter((b: Record<string, unknown>) => b.status === "completed");
  const uniquePatients = new Set(allBookings.map((b: Record<string, unknown>) => b.patient_id as string));
  // Agreement §8.2 — a late cancellation is paid like the session it replaced,
  // once an admin has approved it; it stays `canceled`, so it is added here.
  const paidLateCancels = allBookings.filter(
    (b: Record<string, unknown>) =>
      b.outcome_report === "late_cancel" && b.outcome_review_status === "approved"
  );
  const revenue = [...closed, ...paidLateCancels].reduce(
    (sum: number, b: Record<string, unknown>) => sum + Number(b.price_at_booking || 0),
    0
  );

  const now = Date.now();
  const startsAt = (b: Record<string, unknown>) =>
    israelWallClockToUtc(b.scheduled_date as string, String(b.scheduled_time).slice(0, 5));
  const needsReport = (b: Record<string, unknown>) =>
    b.status === "confirmed" && !b.qr_scanned_at && !b.outcome_report && startsAt(b) <= now;

  // Fetch domain names for recent bookings
  const recentRaw = allBookings.slice(0, 10);
  // Oldest first, so the session waiting longest for its report is on top.
  const awaitingRaw = allBookings.filter(needsReport).reverse();
  const domainIds = [
    ...new Set(
      [...recentRaw, ...awaitingRaw]
        .map((b: Record<string, unknown>) => b.domain_id as string)
        .filter(Boolean)
    ),
  ];
  let domainMap = new Map<string, string>();
  if (domainIds.length > 0) {
    const { data: domains } = await supabase
      .from("treatment_domains")
      .select(TAXONOMY_NAME_COLUMNS)
      .in("id", domainIds);
    // The therapist's own dashboard — their language, Hebrew when the type
    // has no English name yet.
    domainMap = localisedNameMap(domains, locale);
  }

  // Terms §4 — session length and who the session is for, read on their own
  // so a failure there can't empty the list (see fetchBookingExtras).
  const extras = await fetchBookingExtras([
    ...new Set([...recentRaw, ...awaitingRaw].map((b: Record<string, unknown>) => b.id as string)),
  ]);

  const toRow = (b: Record<string, unknown>): RecentBooking => {
    const patientUser = b.users as { full_name: string } | null;
    return {
      id: b.id as string,
      patientName: patientUser?.full_name ?? tLabels("patientFallback"),
      patientImage: "",
      domain: domainMap.get(b.domain_id as string) ?? "",
      scheduledDate: b.scheduled_date as string,
      scheduledTime: String(b.scheduled_time ?? "").slice(0, 5),
      // #33 — five display statuses, "verified" derived from the QR scan.
      status: deriveBookingStatus({
        status: b.status as string,
        qrScannedAt: b.qr_scanned_at as string | null,
      }),
      price: Number(b.price_at_booking || 0),
      lifecycle: deriveLifecycleLabel({
        expiredAt: b.expired_at as string | null,
        lateCanceledAt: b.late_canceled_at as string | null,
        practitionerCanceledAt: b.practitioner_canceled_at as string | null,
        outcomeReport: b.outcome_report as string | null,
        outcomeReviewStatus: b.outcome_review_status as string | null,
      }),
      canReportOutcome: needsReport(b),
      canCancel: b.status === "confirmed" && startsAt(b) > now,
      durationMinutes: extras.get(b.id as string)?.durationMinutes,
      minor: extras.get(b.id as string)?.minor ?? null,
    };
  };

  return {
    stats: {
      totalClosed: closed.length,
      totalActive: active.length,
      totalPatients: uniquePatients.size,
      totalRevenue: revenue,
    },
    recentBookings: recentRaw.map(toRow),
    awaitingReport: awaitingRaw.map(toRow),
    practitionerName: userData?.full_name ?? "",
  };
}

// Resolve the practitioner_profile.id for the current user, or null if the
// caller isn't authenticated as a practitioner. Used by ownership-scoped
// mutations below so a logged-in non-owner can't approve/decline arbitrary
// bookings.
async function currentPractitionerId(): Promise<string | null> {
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

export async function approveBooking(bookingId: string) {
  const t = await getTranslations("actionErrors");
  const tLabels = await getTranslations("actionLabels");
  const practitionerId = await currentPractitionerId();
  if (!practitionerId) return { success: false, error: t("unauthorized") };

  const supabase = await createClient();
  const admin = createAdminClient();

  // Load the booking so we have token + price for the CardCom charge, plus
  // the scheduling fields the confirmation email + Google Calendar link need.
  const { data: booking } = await supabase
    .from("bookings")
    .select("id, status, practitioner_id, price_at_booking, payment_token, payment_status, patient_id, scheduled_date, scheduled_time, domain_id, created_at, rescheduled_at")
    .eq("id", bookingId)
    .eq("practitioner_id", practitionerId)
    .maybeSingle();
  if (!booking) return { success: false, error: t("unauthorized") };
  // Only a booking awaiting the practitioner's decision may be approved.
  if (booking.status !== "pending_practitioner_approval") {
    return { success: false, error: t("onlyPendingBookingsApprovable") };
  }
  // Terms §5.2 — past its 24 hours the request has lapsed, whether or not the
  // expiry job has reached it yet. Expire it here rather than charge for it.
  if (isRequestOverdue(booking)) {
    const tLife = await getTranslations("bookingLifecycle.errors");
    try {
      await expireBookingRequest({ bookingId });
    } catch (err) {
      console.error("[approveBooking] expiry failed:", err);
    }
    return { success: false, error: tLife("requestExpired") };
  }

  // When CardCom is on, charge the tokenized card now. If we don't have a
  // token (e.g. the patient never completed the payment page) we surface a
  // friendly error and keep the booking pending so they can retry.
  let transactionId: string | null = null;
  // A package-paid session ("paid") and one wallet credit covered in full (₪0
  // left) never went through the payment page, so there is no token — and
  // nothing to charge. Requiring one made both impossible to approve.
  const nothingToCharge =
    booking.payment_status === "paid" || Number(booking.price_at_booking) <= 0;
  if (isCardcomEnabled() && !nothingToCharge) {
    if (!booking.payment_token) {
      return { success: false, error: t("paymentNotCompletedByPatient") };
    }
    if (booking.payment_status !== "tokenized") {
      // Already charged or in a terminal state — don't double-charge.
      if (booking.payment_status === "charged") {
        // Just confirm the booking; don't re-run a charge.
      } else {
        return { success: false, error: t("paymentStatusNotChargeable") };
      }
    } else {
      // Fetch patient identity for the receipt.
      const { data: patientUser } = await admin
        .from("users")
        .select("full_name, email")
        .eq("id", booking.patient_id)
        .single();
      const charge = await chargeToken({
        token: booking.payment_token,
        amount: Number(booking.price_at_booking),
        returnValue: booking.id,
        productName: tLabels("healiTreatment"),
        createInvoice: true,
        customer: {
          fullName: patientUser?.full_name ?? undefined,
          email: patientUser?.email ?? undefined,
        },
      });
      if (!charge.success) {
        await supabase
          .from("bookings")
          .update({ payment_status: "failed", payment_failure_reason: charge.error })
          .eq("id", booking.id);
        return { success: false, error: t("chargeFailed", { error: String(charge.error) }) };
      }
      transactionId = charge.data.transactionId;
    }
  }

  const { data, error } = await supabase
    .from("bookings")
    .update({
      status: "confirmed",
      // A session paid from a package stays "paid". Marking it charged made a
      // later cancellation both return the session AND credit the price. A
      // fully credit-covered one is "paid" too: its credit comes back through
      // applied_credit_amount, not as a refund of a charge.
      payment_status: nothingToCharge ? "paid" : "charged",
      payment_transaction_id: transactionId ?? undefined,
      updated_at: new Date().toISOString(),
    })
    .eq("id", bookingId)
    .eq("practitioner_id", practitionerId)
    .eq("status", "pending_practitioner_approval")
    .select("id")
    .maybeSingle();
  if (error || !data) {
    // Charged, but the booking stopped waiting in the meantime — it lapsed, or
    // the patient cancelled, while the card was being charged. Hand the money
    // straight back rather than keep it for a session that won't happen. (A
    // failed write is ambiguous, so it is left for an admin as before.)
    if (!error && transactionId) {
      const refund = await refundTransaction({
        transactionId,
        amount: Number(booking.price_at_booking),
      });
      if (!refund.success) {
        console.error("[approveBooking] refund after a lost claim failed:", refund.error, { bookingId });
      }
    }
    return { success: false, error: error ? t("bookingApproveFailed") : t("unauthorized") };
  }

  // Confirmed — the booking goes on the therapist's Google Calendar when one
  // is connected. Best-effort, never blocks the approval.
  await addBookingToTherapistCalendar(bookingId);

  // Best-effort: send the patient a confirmation email with an "Add to Google
  // Calendar" link. Failure here doesn't block the approval — the booking is
  // already confirmed in the DB and visible in /my-treatments.
  try {
    const { data: pracProfile } = await supabase
      .from("practitioner_profiles")
      .select("user_id, city")
      .eq("id", practitionerId)
      .single();

    if (pracProfile) {
      const [{ data: patientUser }, { data: pracUser }, { data: domain }] = await Promise.all([
        admin.from("users").select("full_name, email").eq("id", booking.patient_id).single(),
        supabase.from("users").select("full_name").eq("id", pracProfile.user_id).single(),
        supabase
          .from("treatment_domains")
          .select("name, name_en")
          .eq("id", booking.domain_id)
          .single(),
      ]);

      // In-app as well as by email. Only the 24h auto-approval used to create
      // this notification, so a therapist's own approval was silent in the app.
      await admin.from("notifications").insert({
        user_id: booking.patient_id,
        type: "booking_approved",
        payload: {
          bookingId,
          practitionerName: pracUser?.full_name ?? "",
          scheduledDate: booking.scheduled_date,
          scheduledTime: booking.scheduled_time,
        },
      });

      if (patientUser?.email) {
        const practitionerName = pracUser?.full_name ?? "";
        // Everything below is read by the PATIENT, not the therapist who
        // approved, so it follows the patient's stored language.
        const patientLocale = await localeForUser(booking.patient_id as string);
        const tPatient = await getTranslations({
          locale: patientLocale,
          namespace: "actionLabels",
        });
        // The treatment name lands in the patient's inbox and calendar, so it
        // resolves against their locale too — not the approving therapist's.
        const domainName =
          localisedName(domain, patientLocale) || tPatient("treatmentFallback");

        const calendarLink = generateGoogleCalendarLink({
          title: tPatient("calendarTitle", { domain: domainName, practitioner: practitionerName }),
          date: booking.scheduled_date,
          time: booking.scheduled_time,
          // Terms §4 — the booking's own length; without it, the 55-minute default.
          durationMinutes: (await fetchBookingExtras([bookingId])).get(bookingId)?.durationMinutes,
          location: pracProfile.city || undefined,
          description: tPatient("calendarDescription", {
            domain: domainName,
            practitioner: practitionerName,
          }),
        });

        const { subject, html } = bookingConfirmedEmail({
          patientName: patientUser.full_name ?? "",
          practitionerName,
          domain: domainName,
          date: booking.scheduled_date,
          time: booking.scheduled_time,
          calendarLink,
          locale: patientLocale,
        });
        await sendEmail({ to: patientUser.email, subject, html });
      }
    }
  } catch (err) {
    console.error("[approveBooking] confirmation email failed:", err);
  }

  return { success: true };
}

export async function declineBooking(bookingId: string) {
  const t = await getTranslations("actionErrors");
  const practitionerId = await currentPractitionerId();
  if (!practitionerId) return { success: false, error: t("unauthorized") };

  const supabase = await createClient();
  const { data: booking } = await supabase
    .from("bookings")
    .select("id, patient_id, price_at_booking, payment_status, payment_transaction_id, patient_package_id")
    .eq("id", bookingId)
    .eq("practitioner_id", practitionerId)
    .maybeSingle();
  if (!booking) return { success: false, error: t("unauthorized") };

  // Claim first, money second — the conditional update is what makes the
  // settlement below run exactly once.
  const { data, error } = await supabase
    .from("bookings")
    .update({ status: "declined", updated_at: new Date().toISOString() })
    .eq("id", bookingId)
    .eq("practitioner_id", practitionerId)
    .eq("status", "pending_practitioner_approval")
    .select("id")
    .maybeSingle();
  if (error) return { success: false, error: t("bookingDeclineFailed") };
  if (!data) return { success: false, error: t("unauthorized") };

  // A declined request is settled like a cancellation: a package session goes
  // back to its package, and anything charged comes back. Before this, the
  // status changed and the patient silently lost the session.
  await settleCanceledBooking({
    bookingId,
    patientId: booking.patient_id as string,
    patientPackageId: (booking.patient_package_id as string | null) ?? null,
    priceAtBooking: booking.price_at_booking,
    amount: Number(booking.price_at_booking),
    transactionId: (booking.payment_transaction_id as string | null) ?? null,
    wasCharged: booking.payment_status === "charged",
    currentPaymentStatus: booking.payment_status as string,
  });

  // …and the patient is told, in the app and (best-effort) by email.
  try {
    const admin = createAdminClient();
    const { data: pracProfile } = await admin
      .from("practitioner_profiles")
      .select("users!inner (full_name)")
      .eq("id", practitionerId)
      .single();
    const practitionerName =
      (pracProfile?.users as unknown as { full_name: string } | null)?.full_name ?? "";

    await admin.from("notifications").insert({
      user_id: booking.patient_id,
      type: "booking_declined",
      payload: { bookingId, practitionerName },
    });

    const { data: patientUser } = await admin
      .from("users")
      .select("full_name, email")
      .eq("id", booking.patient_id)
      .single();
    if (patientUser?.email) {
      const { subject, html } = bookingDeclinedEmail({
        patientName: patientUser.full_name ?? "",
        practitionerName,
        locale: await localeForUser(booking.patient_id as string),
      });
      await sendEmail({ to: patientUser.email, subject, html });
    }
  } catch (err) {
    console.error("[declineBooking] patient notification failed:", err);
  }

  return { success: true };
}

interface LifecycleActionResult {
  success: boolean;
  error?: string;
}

/**
 * Report what happened to a session the QR scan didn't verify — Terms §6.2,
 * Therapist Agreement §7.2 and §8.2.
 *
 *   - "attended": the treatment took place but the QR couldn't be scanned. It
 *     stands in for the scan, so it needs a note saying what happened.
 *   - "no_show": the patient didn't arrive. The note is optional.
 *
 * Neither takes effect on its own: the report waits for an admin in the
 * Pending Approvals hub, and only an approved one completes the booking and
 * makes it payable. Deliberately never sets `qr_scanned_at` — a manual report
 * is not a scan, and the payout rules tell the two apart.
 *
 * One report per booking. A rejected report is final here; the admin who
 * rejected it takes it from there.
 */
export async function reportBookingOutcome(
  bookingId: string,
  kind: TherapistReport,
  note?: string
): Promise<LifecycleActionResult> {
  const t = await getTranslations("actionErrors");
  const tLife = await getTranslations("bookingLifecycle.errors");
  const practitionerId = await currentPractitionerId();
  if (!practitionerId) return { success: false, error: t("unauthorized") };
  if (!(THERAPIST_REPORTS as readonly string[]).includes(kind)) {
    return { success: false, error: tLife("reportNotAllowed") };
  }
  const trimmedNote = (note ?? "").trim().slice(0, 1000);
  if (kind === "attended" && trimmedNote.length < 3) {
    return { success: false, error: tLife("attendanceNoteRequired") };
  }

  // The service-role client, because the lifecycle columns are closed to
  // signed-in users at the database; ownership is checked by the filter.
  const admin = createAdminClient();
  const { data: booking } = await admin
    .from("bookings")
    .select("id, status, patient_id, scheduled_date, scheduled_time, qr_scanned_at, outcome_report")
    .eq("id", bookingId)
    .eq("practitioner_id", practitionerId)
    .maybeSingle();
  if (!booking) return { success: false, error: t("unauthorized") };
  if (booking.status !== "confirmed" || booking.qr_scanned_at || booking.outcome_report) {
    return { success: false, error: tLife("reportNotAllowed") };
  }
  const time = String(booking.scheduled_time).slice(0, 5);
  if (israelWallClockToUtc(booking.scheduled_date as string, time) > Date.now()) {
    return { success: false, error: tLife("reportBeforeSession") };
  }

  const now = new Date().toISOString();
  const { data: claimed, error } = await admin
    .from("bookings")
    .update({
      outcome_report: kind,
      outcome_report_note: trimmedNote || null,
      outcome_reported_at: now,
      outcome_review_status: "pending",
      updated_at: now,
    })
    .eq("id", bookingId)
    .eq("practitioner_id", practitionerId)
    .eq("status", "confirmed")
    .is("qr_scanned_at", null)
    .is("outcome_report", null)
    .select("id");
  if (error) return { success: false, error: tLife("reportFailed") };
  if (!claimed || claimed.length === 0) return { success: false, error: tLife("reportNotAllowed") };

  // The report waits in the admins' queue; tell them it's there.
  try {
    const parties = await loadBookingParties(booking.patient_id as string, practitionerId);
    await notifyAdmins("outcome_report_submitted", {
      bookingId,
      kind,
      practitionerId,
      practitionerName: parties.practitioner.name,
      patientName: parties.patient.name,
      scheduledDate: booking.scheduled_date,
      scheduledTime: time,
    });
  } catch (err) {
    console.error("[reportBookingOutcome] admin notification failed:", err);
  }

  return { success: true };
}

/**
 * The therapist cancels a session they had confirmed — Terms §10.4, Therapist
 * Agreement §4.4 and §8.3.
 *
 * Only before it starts, and only with a reason: the Agreement allows it "for
 * reasonable cause and with immediate notice". The patient gets everything
 * back — the card charge refunded (wallet credit if the refund fails), spent
 * wallet credit restored, a package session returned — and is offered up to
 * three therapists who could see them instead. `practitioner_canceled_at`
 * keeps the session out of every payout.
 */
export async function practitionerCancelBooking(
  bookingId: string,
  reason: string
): Promise<LifecycleActionResult> {
  const t = await getTranslations("actionErrors");
  const tLife = await getTranslations("bookingLifecycle.errors");
  const practitionerId = await currentPractitionerId();
  if (!practitionerId) return { success: false, error: t("unauthorized") };
  const trimmedReason = (reason ?? "").trim().slice(0, 1000);
  if (trimmedReason.length < 3) return { success: false, error: tLife("cancelReasonRequired") };

  const admin = createAdminClient();
  const { data: booking } = await admin
    .from("bookings")
    .select(
      "id, status, patient_id, domain_id, scheduled_date, scheduled_time, price_at_booking, payment_status, payment_transaction_id, patient_package_id"
    )
    .eq("id", bookingId)
    .eq("practitioner_id", practitionerId)
    .maybeSingle();
  if (!booking) return { success: false, error: t("unauthorized") };
  // A request that was never confirmed is declined, not cancelled.
  if (booking.status !== "confirmed") {
    return { success: false, error: tLife("practitionerCancelOnlyConfirmed") };
  }
  const time = String(booking.scheduled_time).slice(0, 5);
  if (israelWallClockToUtc(booking.scheduled_date as string, time) <= Date.now()) {
    return { success: false, error: tLife("practitionerCancelAfterStart") };
  }

  // Claim first, money second — the same exactly-once order as every other
  // cancellation.
  const now = new Date().toISOString();
  const { data: claimed, error } = await admin
    .from("bookings")
    .update({
      status: "canceled",
      practitioner_canceled_at: now,
      cancellation_reason: trimmedReason,
      updated_at: now,
    })
    .eq("id", bookingId)
    .eq("practitioner_id", practitionerId)
    .eq("status", "confirmed")
    .select("id");
  if (error) return { success: false, error: t("bookingCancelFailed") };
  if (!claimed || claimed.length === 0) return { success: false, error: t("bookingNotCancelable") };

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

  await removeBookingFromTherapistCalendar(bookingId);

  try {
    await notifyPractitionerCanceled({
      bookingId,
      practitionerId,
      patientId: booking.patient_id as string,
      domainId: (booking.domain_id as string | null) ?? null,
      scheduledDate: booking.scheduled_date as string,
      scheduledTime: time,
      reason: trimmedReason,
      money: {
        paymentStatus,
        amount,
        packageSessionReturned: Boolean(booking.patient_package_id),
        creditRestored,
      },
    });
  } catch (err) {
    console.error("[practitionerCancelBooking] notification failed:", err);
  }

  return { success: true };
}

/**
 * The patient by email and in the app, with therapists who could see them
 * instead; the Heali team in the app, since cancellations count towards the
 * therapist's quality review (Agreement §8.3).
 */
async function notifyPractitionerCanceled(args: {
  bookingId: string;
  practitionerId: string;
  patientId: string;
  domainId: string | null;
  scheduledDate: string;
  scheduledTime: string;
  reason: string;
  money: Parameters<typeof practitionerCanceledPatientEmail>[0]["money"];
}) {
  const admin = createAdminClient();
  const [parties, { data: profile }] = await Promise.all([
    loadBookingParties(args.patientId, args.practitionerId),
    admin.from("practitioner_profiles").select("city").eq("id", args.practitionerId).maybeSingle(),
  ]);
  // Near where the patient had planned to go — the cancelled session's city.
  const alternatives = await suggestAlternativePractitioners({
    excludePractitionerId: args.practitionerId,
    domainId: args.domainId,
    city: (profile?.city as string | null) ?? null,
  });
  const siteUrl = publicSiteUrl();
  const discoveryPath = args.domainId ? `/discovery?domainId=${args.domainId}` : "/discovery";
  const base = {
    bookingId: args.bookingId,
    scheduledDate: args.scheduledDate,
    scheduledTime: args.scheduledTime,
    practitionerName: parties.practitioner.name,
  };

  await admin.from("notifications").insert({
    user_id: args.patientId,
    type: "booking_canceled_by_practitioner",
    payload: {
      ...base,
      discoveryPath,
      alternatives: alternatives.map((a) => ({ id: a.id, name: a.name })),
    },
  });

  await notifyAdmins("booking_canceled_by_practitioner_admin", {
    ...base,
    practitionerId: args.practitionerId,
    patientName: parties.patient.name,
    reason: args.reason,
  });

  if (parties.patient.email) {
    const { subject, html } = await practitionerCanceledPatientEmail({
      patientName: parties.patient.name,
      practitionerName: parties.practitioner.name,
      date: args.scheduledDate,
      time: args.scheduledTime,
      reason: args.reason,
      money: args.money,
      alternatives: alternatives.map((a) => ({
        name: a.name,
        city: a.city,
        rating: a.rating,
        bookUrl: `${siteUrl}/practitioners/${a.id}/book`,
      })),
      discoveryUrl: `${siteUrl}${discoveryPath}`,
      locale: await localeForUser(args.patientId),
    });
    await sendEmail({ to: parties.patient.email, subject, html });
  }
}
