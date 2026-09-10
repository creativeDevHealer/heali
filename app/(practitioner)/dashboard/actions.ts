"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCardcomEnabled, chargeToken } from "@/lib/payments/cardcom";
import { sendEmail } from "@/lib/email/client";
import { bookingConfirmedEmail, bookingDeclinedEmail } from "@/lib/email/templates";
import { settleCanceledBooking } from "@/lib/payments/settle-cancellation";
import { addBookingToTherapistCalendar } from "@/lib/google/events";
import { generateGoogleCalendarLink } from "@/lib/utils/calendar-link";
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
  status: DisplayBookingStatus;
  price: number;
}

export async function fetchDashboardData(): Promise<{
  stats: DashboardStats;
  recentBookings: RecentBooking[];
  practitionerName: string;
}> {
  const tLabels = await getTranslations("actionLabels");
  const locale = (await getLocale()) as Locale;
  const supabase = await createClient();
  const admin = createAdminClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { stats: { totalClosed: 0, totalActive: 0, totalPatients: 0, totalRevenue: 0 }, recentBookings: [], practitionerName: "" };

  // Get user name
  const { data: userData } = await supabase.from("users").select("full_name").eq("id", user.id).single();

  // Get practitioner profile
  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();

  if (!profile) return { stats: { totalClosed: 0, totalActive: 0, totalPatients: 0, totalRevenue: 0 }, recentBookings: [], practitionerName: userData?.full_name ?? "" };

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
      users!bookings_patient_id_fkey (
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
  const revenue = closed.reduce((sum: number, b: Record<string, unknown>) => sum + Number(b.price_at_booking || 0), 0);

  // Fetch domain names for recent bookings
  const recentRaw = allBookings.slice(0, 10);
  const domainIds = [...new Set(recentRaw.map((b: Record<string, unknown>) => b.domain_id as string).filter(Boolean))];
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

  const recentBookings: RecentBooking[] = recentRaw.map((b: Record<string, unknown>) => {
    const patientUser = b.users as { full_name: string } | null;
    return {
      id: b.id as string,
      patientName: patientUser?.full_name ?? tLabels("patientFallback"),
      patientImage: "",
      domain: domainMap.get(b.domain_id as string) ?? "",
      scheduledDate: b.scheduled_date as string,
      // #33 — five display statuses, "verified" derived from the QR scan.
      status: deriveBookingStatus({
        status: b.status as string,
        qrScannedAt: b.qr_scanned_at as string | null,
      }),
      price: Number(b.price_at_booking || 0),
    };
  });

  return {
    stats: {
      totalClosed: closed.length,
      totalActive: active.length,
      totalPatients: uniquePatients.size,
      totalRevenue: revenue,
    },
    recentBookings,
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
    .select("id, status, practitioner_id, price_at_booking, payment_token, payment_status, patient_id, scheduled_date, scheduled_time, domain_id")
    .eq("id", bookingId)
    .eq("practitioner_id", practitionerId)
    .maybeSingle();
  if (!booking) return { success: false, error: t("unauthorized") };
  // Only a booking awaiting the practitioner's decision may be approved.
  if (booking.status !== "pending_practitioner_approval") {
    return { success: false, error: t("onlyPendingBookingsApprovable") };
  }

  // When CardCom is on, charge the tokenized card now. If we don't have a
  // token (e.g. the patient never completed the payment page) we surface a
  // friendly error and keep the booking pending so they can retry.
  let transactionId: string | null = null;
  if (isCardcomEnabled()) {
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
      // later cancellation both return the session AND credit the price.
      payment_status: booking.payment_status === "paid" ? "paid" : "charged",
      payment_transaction_id: transactionId ?? undefined,
      updated_at: new Date().toISOString(),
    })
    .eq("id", bookingId)
    .eq("practitioner_id", practitionerId)
    .eq("status", "pending_practitioner_approval")
    .select("id")
    .maybeSingle();
  if (error) return { success: false, error: t("bookingApproveFailed") };
  if (!data) return { success: false, error: t("unauthorized") };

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
          // Default duration — bookings schema doesn't carry an explicit length yet.
          durationMinutes: 60,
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
