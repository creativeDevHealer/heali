"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { sendEmail } from "@/lib/email/client";
import { bookingCanceledEmail, practitionerBookingCanceledEmail } from "@/lib/email/templates";
import { localeForUser } from "@/lib/email/locale";
import { settleCanceledBooking } from "@/lib/payments/settle-cancellation";
import { removeBookingFromTherapistCalendar } from "@/lib/google/events";
import { getLocale, getTranslations } from "next-intl/server";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  localisedNameMap,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";

function daysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}

function pctChange(last: number, prev: number): number {
  if (prev === 0) return last > 0 ? 100 : 0;
  return Math.round(((last - prev) / prev) * 100);
}

export async function fetchAdminStats() {
  await requireAdmin();
  const supabase = createAdminClient();

  const [usersRes, practRes, patientsRes, bookingsRes] = await Promise.all([
    supabase.from("users").select("id", { count: "exact", head: true }),
    supabase.from("users").select("id", { count: "exact", head: true }).eq("role", "practitioner"),
    supabase.from("users").select("id", { count: "exact", head: true }).eq("role", "patient"),
    supabase.from("bookings").select("id", { count: "exact", head: true }),
  ]);

  // Revenue
  const { data: completedBookings } = await supabase
    .from("bookings")
    .select("price_at_booking")
    .eq("status", "completed");

  const revenue = (completedBookings ?? []).reduce(
    (sum: number, b: { price_at_booking: string }) => sum + Number(b.price_at_booking || 0), 0
  );

  // Pending practitioners
  const { count: pendingPractitioners } = await supabase
    .from("practitioner_profiles")
    .select("id", { count: "exact", head: true })
    .eq("verification_status", "submitted");

  // Pending reviews
  const { count: pendingReviews } = await supabase
    .from("reviews")
    .select("id", { count: "exact", head: true })
    .eq("status", "submitted");

  // Month-over-month trends (last 30d vs prior 30d) by created_at.
  const d30 = daysAgoIso(30);
  const d60 = daysAgoIso(60);
  const since = (table: string, sinceIso: string, untilIso?: string, role?: string) => {
    let q = supabase.from(table).select("id", { count: "exact", head: true }).gte("created_at", sinceIso);
    if (untilIso) q = q.lt("created_at", untilIso);
    if (role) q = q.eq("role", role);
    return q;
  };
  const [bL, bP, ptL, ptP, prL, prP] = await Promise.all([
    since("bookings", d30), since("bookings", d60, d30),
    since("users", d30, undefined, "patient"), since("users", d60, d30, "patient"),
    since("users", d30, undefined, "practitioner"), since("users", d60, d30, "practitioner"),
  ]);

  return {
    totalUsers: usersRes.count ?? 0,
    totalPractitioners: practRes.count ?? 0,
    totalPatients: patientsRes.count ?? 0,
    totalBookings: bookingsRes.count ?? 0,
    totalRevenue: revenue,
    pendingPractitioners: pendingPractitioners ?? 0,
    pendingReviews: pendingReviews ?? 0,
    trends: {
      bookings: pctChange(bL.count ?? 0, bP.count ?? 0),
      patients: pctChange(ptL.count ?? 0, ptP.count ?? 0),
      practitioners: pctChange(prL.count ?? 0, prP.count ?? 0),
    },
  };
}

export interface AdminTransaction {
  id: string;
  amount: number;
  paymentStatus: string;
  status: string;
  typeOfTreatment: string;
  treatmentDate: string;
  patientName: string;
  patientAvatar: string;
  therapistName: string;
  therapistAvatar: string;
  therapistProfileId: string;
  patientId: string;
  category: string;
  orderNumber: string;
}

export interface TransactionFilters {
  status?: string;
  paymentStatus?: string;
  domainId?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
}

export async function fetchAdminTransactions(
  filters: TransactionFilters = {}
): Promise<AdminTransaction[]> {
  await requireAdmin();
  try {
    const supabase = createAdminClient();
    // Treatment-type names come out of the database in Hebrew; the admin panel
    // follows the request locale like the rest of the UI.
    const locale = (await getLocale()) as Locale;

    let q = supabase
      .from("bookings")
      .select(
        "id, price_at_booking, payment_status, status, scheduled_date, payment_reference, patient_id, practitioner_id, domain_id, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(100);

    if (filters.status) q = q.eq("status", filters.status);
    // A session taken out of a package is `paid`, not `charged`; both read
    // as "paid" to an admin looking at the list.
    if (filters.paymentStatus === "charged") {
      q = q.in("payment_status", ["charged", "paid"]);
    } else if (filters.paymentStatus) {
      q = q.eq("payment_status", filters.paymentStatus);
    }
    if (filters.domainId) q = q.eq("domain_id", filters.domainId);
    if (filters.dateFrom) q = q.gte("scheduled_date", filters.dateFrom);
    if (filters.dateTo) q = q.lte("scheduled_date", filters.dateTo);

    const { data: rows, error } = await q;
    if (error || !rows?.length) return [];

    const patientIds = [...new Set(rows.map((r) => r.patient_id))];
    const practIds = [...new Set(rows.map((r) => r.practitioner_id))];
    const domainIds = [...new Set(rows.map((r) => r.domain_id))];

    const [patientsRes, practRes, domainsRes] = await Promise.all([
      supabase.from("users").select("id, full_name, profile_photo_url").in("id", patientIds),
      supabase.from("practitioner_profiles").select("id, user_id, profile_photo_url").in("id", practIds),
      supabase.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).in("id", domainIds),
    ]);

    const practUserIds = [...new Set((practRes.data ?? []).map((p) => p.user_id))];
    const { data: practUsers } = await supabase
      .from("users")
      .select("id, full_name, profile_photo_url")
      .in("id", practUserIds.length ? practUserIds : ["00000000-0000-0000-0000-000000000000"]);

    const patientMap = new Map((patientsRes.data ?? []).map((u) => [u.id, u]));
    const domainMap = localisedNameMap(domainsRes.data ?? [], locale);
    const practUserMap = new Map((practUsers ?? []).map((u) => [u.id, u]));
    const practMap = new Map(
      (practRes.data ?? []).map((p) => [p.id, { user: practUserMap.get(p.user_id), photo: p.profile_photo_url }])
    );

    let result: AdminTransaction[] = rows.map((r) => {
      const pat = patientMap.get(r.patient_id);
      const pr = practMap.get(r.practitioner_id);
      return {
        id: r.id,
        amount: Number(r.price_at_booking || 0),
        paymentStatus: r.payment_status,
        status: r.status,
        // A stable key, not a label: the table both filters on this value and
        // renders it, so it must not change with the admin's language.
        typeOfTreatment: "single",
        treatmentDate: r.scheduled_date,
        patientName: pat?.full_name ?? "—",
        patientAvatar: pat?.profile_photo_url ?? "",
        therapistName: pr?.user?.full_name ?? "—",
        therapistAvatar: pr?.user?.profile_photo_url ?? pr?.photo ?? "",
        therapistProfileId: r.practitioner_id,
        patientId: r.patient_id,
        category: domainMap.get(r.domain_id) ?? "—",
        orderNumber: r.payment_reference ?? r.id.slice(0, 8).toUpperCase(),
      };
    });

    if (filters.search) {
      const s = filters.search.toLowerCase();
      result = result.filter(
        (t) =>
          t.patientName.toLowerCase().includes(s) ||
          t.therapistName.toLowerCase().includes(s) ||
          t.orderNumber.toLowerCase().includes(s) ||
          t.category.toLowerCase().includes(s)
      );
    }

    return result;
  } catch (err) {
    console.error("[fetchAdminTransactions]", err);
    return [];
  }
}

export async function fetchTreatmentDomains(): Promise<{ id: string; name: string }[]> {
  await requireAdmin();
  try {
    const supabase = createAdminClient();
    const locale = (await getLocale()) as Locale;
    // Ordered by the Hebrew name so the dropdown keeps a stable order in both
    // languages; only the label shown follows the locale.
    const { data } = await supabase
      .from("treatment_domains")
      .select(TAXONOMY_NAME_COLUMNS)
      .order("name");
    return (data ?? []).map((d) => ({ id: d.id as string, name: localisedName(d, locale) }));
  } catch {
    return [];
  }
}

interface AdminActionResult {
  success: boolean;
  error?: string;
  /** The booking's payment status after the action, so the table can update in place. */
  paymentStatus?: string;
}

/**
 * Which bookings an admin may cancel — the same set the patient's own cancel
 * allows. A completed session is excluded on purpose: the treatment happened,
 * the payout may already have gone out, and the therapist email would tell them
 * a slot had freed up that never will.
 */
const CANCELABLE_STATUSES = ["requested", "pending_practitioner_approval", "confirmed"];

/** The statuses an admin may set by hand. */
const ASSIGNABLE_PAYMENT_STATUSES = [
  "pending",
  "charged",
  "failed",
  "refunded",
  "credited",
] as const;

/**
 * Cancel a booking on behalf of the platform.
 *
 * Deliberately not the same call the patient makes. The patient's own cancel
 * enforces the 24-hour window (#51); an admin cancelling is the escape hatch for
 * when that window is exactly the problem — the therapist fell ill, the clinic
 * closed, a payment turned out to be fraudulent — so the window is not applied
 * here. What is kept is the money handling: whatever was charged comes back, to
 * the card when CardCom can do it and to the wallet otherwise, so an admin
 * cancel can never leave a patient out of pocket.
 *
 * Both sides are told. A patient-initiated cancel only emails the patient, but
 * neither party is expecting this one, and the therapist has a slot to reclaim.
 */
export async function adminCancelBooking(
  bookingId: string,
  reason: string
): Promise<AdminActionResult> {
  const actingAdmin = await requireAdmin();
  const t = await getTranslations("actionErrors");
  const trimmedReason = reason.trim();
  // An admin cancelling someone else's appointment has to say why: it is the
  // only thing the patient and therapist receive explaining it.
  if (trimmedReason.length < 3) return { success: false, error: t("cancelReasonRequired") };

  const supabase = createAdminClient();

  const { data: booking } = await supabase
    .from("bookings")
    .select(
      "id, patient_id, practitioner_id, scheduled_date, scheduled_time, price_at_booking, status, payment_status, payment_transaction_id, patient_package_id"
    )
    .eq("id", bookingId)
    .maybeSingle();

  if (!booking) return { success: false, error: t("bookingNotFound") };
  if (!CANCELABLE_STATUSES.includes(booking.status as string)) {
    return { success: false, error: t("bookingNotCancelable") };
  }

  const amount = Number(booking.price_at_booking) || 0;
  const transactionId = (booking.payment_transaction_id as string) ?? null;
  // Whether money was taken is a question about the payment status alone. The
  // transaction id only decides HOW it comes back: with CardCom off, or on a
  // booking reconciled by hand (a bank transfer marked paid), there is nothing to
  // reverse but the patient is just as much out of pocket.
  const wasCharged = booking.payment_status === "charged";

  // Claim first, money second. Conditioning the update on the booking still being
  // cancelable is what makes everything below exactly-once: a retry, a second
  // admin, or a direct invocation updates no rows and stops here. Doing it before
  // the refund also means a crash mid-flight can never leave money returned on a
  // booking that is still live.
  const { data: claimed, error: cancelError } = await supabase
    .from("bookings")
    .update({
      status: "canceled",
      cancellation_reason: trimmedReason,
      updated_at: new Date().toISOString(),
    })
    .eq("id", bookingId)
    .in("status", CANCELABLE_STATUSES)
    .select("id");
  if (cancelError) return { success: false, error: t("bookingCancelFailed") };
  if (!claimed || claimed.length === 0) {
    return { success: false, error: t("bookingNotCancelable") };
  }

  const newPaymentStatus = await settleCanceledBooking({
    bookingId,
    patientId: booking.patient_id as string,
    // #51 — a package-paid session goes back to the package it came from.
    patientPackageId: (booking.patient_package_id as string | null) ?? null,
    priceAtBooking: booking.price_at_booking,
    amount,
    transactionId,
    wasCharged,
    currentPaymentStatus: booking.payment_status as string,
  });

  // Off the therapist's Google Calendar, if it was on it.
  await removeBookingFromTherapistCalendar(bookingId);

  await supabase.from("admin_booking_actions").insert({
    booking_id: bookingId,
    admin_id: actingAdmin.id,
    action: "cancel",
    from_value: booking.payment_status as string,
    to_value: newPaymentStatus,
    reason: trimmedReason,
  });

  // Best-effort from here: the cancellation is committed, and a failed email
  // must not turn into a failed cancel.
  try {
    await notifyBookingCanceledByAdmin({
      booking,
      amount,
      newPaymentStatus,
      reason: trimmedReason,
    });
  } catch (err) {
    console.error("[adminCancelBooking] notification failed:", err);
  }

  return { success: true, paymentStatus: newPaymentStatus };
}

/**
 * Tell both sides an admin cancelled the booking.
 *
 * Each message is written in its own recipient's stored language — the admin who
 * pressed the button may read neither of them.
 */
async function notifyBookingCanceledByAdmin(args: {
  booking: Record<string, unknown>;
  amount: number;
  newPaymentStatus: string;
  reason: string;
}) {
  const { booking, amount, newPaymentStatus, reason } = args;
  const supabase = createAdminClient();
  const patientId = booking.patient_id as string;

  const [{ data: patient }, { data: practitioner }] = await Promise.all([
    supabase.from("users").select("full_name, email").eq("id", patientId).maybeSingle(),
    supabase
      .from("practitioner_profiles")
      .select("user_id, users!inner(full_name, email)")
      .eq("id", booking.practitioner_id as string)
      .maybeSingle(),
  ]);

  const refundDestination: "wallet" | "card" | "none" =
    newPaymentStatus === "credited" ? "wallet" : newPaymentStatus === "refunded" ? "card" : "none";

  if (patient?.email) {
    const { subject, html } = bookingCanceledEmail({
      patientName: (patient.full_name as string) ?? "",
      amount: refundDestination === "none" ? 0 : amount,
      refundDestination,
      locale: await localeForUser(patientId),
    });
    await sendEmail({ to: patient.email as string, subject, html });
  }

  const practitionerUser = practitioner?.users as unknown as {
    full_name: string;
    email: string;
  } | null;
  const practitionerUserId = practitioner?.user_id as string | undefined;

  if (practitionerUser?.email && practitionerUserId) {
    const { subject, html } = practitionerBookingCanceledEmail({
      practitionerName: practitionerUser.full_name ?? "",
      patientName: (patient?.full_name as string) ?? "",
      date: booking.scheduled_date as string,
      time: String(booking.scheduled_time ?? "").slice(0, 5),
      reason,
      locale: await localeForUser(practitionerUserId),
    });
    await sendEmail({ to: practitionerUser.email, subject, html });
  }

  // Structured data only; the panel builds the sentence in whatever language the
  // reader is using when they open it. The booking id and date are carried like
  // every other booking notification so the row can be traced back to it.
  const payload = {
    bookingId: booking.id as string,
    scheduledDate: booking.scheduled_date as string,
    scheduledTime: booking.scheduled_time as string,
    reason,
  };
  await supabase.from("notifications").insert([
    { user_id: patientId, type: "booking_canceled_by_admin", payload },
    ...(practitionerUserId
      ? [{ user_id: practitionerUserId, type: "booking_canceled_by_admin", payload }]
      : []),
  ]);
}

/**
 * Correct the recorded payment status of a booking.
 *
 * Bookkeeping only — this moves no money. It exists because the record and
 * reality drift: a transfer settles out of band, CardCom reports late, a charge
 * gets reconciled by hand. Anything that should actually move money goes through
 * the cancel/refund path instead, which is also why "tokenized" is not
 * assignable: that state belongs to a live CardCom session, not to an admin.
 */
export async function adminUpdatePaymentStatus(
  bookingId: string,
  status: string,
  note?: string
): Promise<AdminActionResult> {
  const actingAdmin = await requireAdmin();
  const t = await getTranslations("actionErrors");

  if (!(ASSIGNABLE_PAYMENT_STATUSES as readonly string[]).includes(status)) {
    return { success: false, error: t("invalidPaymentStatus") };
  }

  const supabase = createAdminClient();
  const { data: booking } = await supabase
    .from("bookings")
    .select("id, payment_status")
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking) return { success: false, error: t("bookingNotFound") };

  if (booking.payment_status === status) return { success: true, paymentStatus: status };

  const { error } = await supabase
    .from("bookings")
    .update({ payment_status: status, updated_at: new Date().toISOString() })
    .eq("id", bookingId);
  if (error) return { success: false, error: t("paymentStatusUpdateFailed") };

  await supabase.from("admin_booking_actions").insert({
    booking_id: bookingId,
    admin_id: actingAdmin.id,
    action: "payment_status",
    from_value: booking.payment_status as string,
    to_value: status,
    reason: note?.trim() || null,
  });

  return { success: true, paymentStatus: status };
}
