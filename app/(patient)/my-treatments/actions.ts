"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { settleCanceledBooking } from "@/lib/payments/settle-cancellation";
import { sendEmail } from "@/lib/email/client";
import { localeForUser } from "@/lib/email/locale";
import { bookingCanceledEmail } from "@/lib/email/templates";
import { removeBookingFromTherapistCalendar } from "@/lib/google/events";
import { inngest } from "@/lib/inngest/client";
import { getLocale, getTranslations } from "next-intl/server";
import { TAXONOMY_NAME_COLUMNS, localisedNameMap } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { israelWallClockToUtc } from "@/lib/availability/app-time";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface BookingItem {
  id: string;
  practitionerId: string;
  /** users.id of the practitioner — needed to open a conversation (#53) */
  practitionerUserId: string;
  orderNumber: string;
  practitionerName: string;
  practitionerImage: string;
  domain: string;
  scheduledDate: string;
  scheduledTime: string;
  city: string;
  price: number;
  status: string;
  /**
   * #51 — cancelling is only allowed while more than 24h remain. Computed on
   * the server so the UI and the guard in cancelBooking agree.
   */
  canCancel: boolean;
  /** #52 — booked but not yet confirmed by the practitioner. */
  isPendingApproval: boolean;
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
      domain_id,
      practitioner_id,
      practitioner_profiles!inner (
        user_id,
        city,
        profile_photo_url,
        domain_ids,
        users!inner (
          full_name
        )
      )
    `)
    .eq("patient_id", user.id)
    .order("scheduled_date", { ascending: false });

  if (!bookings) return { active: [], completed: [], canceled: [] };

  // Fetch domain names
  const allDomainIds = [...new Set(bookings.flatMap((b: Record<string, unknown>) => {
    const profile = b.practitioner_profiles as Record<string, unknown>;
    return (profile?.domain_ids as string[]) ?? [];
  }))];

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

  const mapBooking = (b: Record<string, unknown>): BookingItem => {
    const profile = b.practitioner_profiles as Record<string, unknown>;
    const practUser = profile?.users as { full_name: string };
    const domainIds = (profile?.domain_ids as string[]) ?? [];

    return {
      id: b.id as string,
      practitionerId: (b.practitioner_id as string) ?? "",
      practitionerUserId: (profile?.user_id as string) ?? "",
      orderNumber: (b.id as string).slice(0, 8).toUpperCase(),
      practitionerName: practUser?.full_name ?? "",
      practitionerImage: (profile?.profile_photo_url as string) ?? "/images/practitioners/practitioner-1.jpg",
      domain: domainIds.map((id: string) => domainMap.get(id)).filter(Boolean)[0] ?? "",
      scheduledDate: b.scheduled_date as string,
      scheduledTime: b.scheduled_time as string,
      city: (profile?.city as string) ?? "",
      price: Number(b.price_at_booking),
      status: b.status as string,
      canCancel: hoursUntil(b) > 24,
      canReschedule: hoursUntil(b) > 24 && !b.rescheduled_at,
      isPendingApproval:
        b.status === "requested" || b.status === "pending_practitioner_approval",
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

export async function cancelBooking(bookingId: string, reason?: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  // Fetch booking to validate + use payment info for refund routing
  const { data: booking } = await supabase
    .from("bookings")
    .select("id, patient_id, scheduled_date, scheduled_time, price_at_booking, status, payment_status, payment_transaction_id, patient_package_id")
    .eq("id", bookingId)
    .single();

  if (!booking) return { success: false, error: t("bookingNotFound") };
  if (booking.patient_id !== user.id) return { success: false, error: t("noPermission") };
  if (!["requested", "pending_practitioner_approval", "confirmed"].includes(booking.status)) {
    return { success: false, error: t("bookingNotCancelable") };
  }

  // Policy:
  //   >24h before the treatment → cancellable; whatever was charged comes back,
  //     to the card when there is a transaction to reverse and to the wallet
  //     otherwise (see settleCanceledBooking)
  //   <24h before the treatment → not cancellable at all, enforced below
  const scheduledAt = israelWallClockToUtc(booking.scheduled_date, booking.scheduled_time);
  const hoursUntil = (scheduledAt - Date.now()) / (1000 * 60 * 60);
  const isLate = hoursUntil < 24;

  // #51 — the cancel button hides inside 24h, but the action is reachable
  // directly, so the window is enforced here too rather than trusting the UI.
  if (isLate) {
    return {
      success: false,
      error: t("cancelWithin24h"),
    };
  }
  // Whether money was taken is a question about the payment status alone — the
  // transaction id only decides how it comes back. Requiring it here meant a
  // booking charged with CardCom off (no transaction recorded) was cancelled
  // with neither a refund nor a credit.
  const wasCharged = booking.payment_status === "charged";

  // Claim first, money second — conditioning the update on the booking still
  // being cancelable makes the settlement below exactly-once, and means a crash
  // mid-flight can never leave money returned on a booking that is still live.
  const { data: claimed, error: cancelError } = await supabase
    .from("bookings")
    .update({
      status: "canceled",
      cancellation_reason: reason ?? "",
      updated_at: new Date().toISOString(),
    })
    .eq("id", bookingId)
    .in("status", ["requested", "pending_practitioner_approval", "confirmed"])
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

  return { success: true };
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
      "id, patient_id, practitioner_id, scheduled_date, scheduled_time, status, rescheduled_at"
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

  // Someone else's booking in the target slot (#30 — same guard the initial
  // booking uses, so two patients can't land on one slot).
  const { data: clash } = await admin
    .from("bookings")
    .select("id")
    .eq("practitioner_id", booking.practitioner_id)
    .eq("scheduled_date", newDate)
    .eq("scheduled_time", newTime)
    .in("status", ["requested", "pending_practitioner_approval", "confirmed"])
    .neq("id", bookingId)
    .limit(1);
  if (clash && clash.length > 0) {
    return { success: false, error: t("slotJustTaken") };
  }

  // #32 — and the patient must not already be booked elsewhere at that time.
  const { data: ownClash } = await admin
    .from("bookings")
    .select("id")
    .eq("patient_id", user.id)
    .eq("scheduled_date", newDate)
    .eq("scheduled_time", newTime)
    .in("status", ["requested", "pending_practitioner_approval", "confirmed"])
    .neq("id", bookingId)
    .limit(1);
  if (ownClash && ownClash.length > 0) {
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
