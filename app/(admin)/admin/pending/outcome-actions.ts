"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getTranslations } from "next-intl/server";
import { inngest } from "@/lib/inngest/client";
import { emitLifecycleEvent } from "@/lib/inngest/lifecycle-events";
import { loadBookingParties } from "@/lib/bookings/notify";
import type { OutcomeReport } from "@/lib/bookings/lifecycle";

/**
 * Treatment outcome reports — the admin half of Terms §6.2 and Therapist
 * Agreement §7.2 and §8.2.
 *
 * A therapist's "the treatment took place" (the QR couldn't be scanned) or
 * "the patient didn't arrive", and the late-cancel report a late cancellation
 * files on its own, count for nothing until an admin approves them here:
 *
 *   - approved "attended" → the booking completes, and the patient gets the
 *     same satisfaction survey a QR scan would have triggered
 *   - approved "no_show"  → the booking completes, labelled a no-show; no refund
 *   - approved "late_cancel" → stays cancelled; the therapist is paid for it
 *   - rejected → nothing changes and the session isn't paid; the note says why
 *
 * Payouts read `outcome_review_status` directly, so approving is what makes a
 * reported session payable.
 */

export interface OutcomeReportItem {
  bookingId: string;
  orderNumber: string;
  kind: OutcomeReport;
  note: string;
  reportedAt: string;
  scheduledDate: string;
  scheduledTime: string;
  patientName: string;
  therapistName: string;
  practitionerId: string;
  price: number;
  paymentStatus: string;
  usesPackage: boolean;
  /** The patient cancelled — a late cancel's reason, in their words. */
  cancellationReason: string;
  /** The QR was scanned after the report was filed — the report is moot. */
  qrScannedAt: string | null;
  status: string;
}

export async function fetchOutcomeReports(): Promise<OutcomeReportItem[]> {
  await requireAdmin();
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("bookings")
    .select(`
      id, status, practitioner_id, scheduled_date, scheduled_time, price_at_booking,
      payment_status, patient_package_id, cancellation_reason, qr_scanned_at,
      outcome_report, outcome_report_note, outcome_reported_at,
      practitioner_profiles!inner ( display_name, users!inner ( full_name ) ),
      users!patient_id ( full_name )
    `)
    .eq("outcome_review_status", "pending")
    .order("outcome_reported_at", { ascending: true });
  if (error) {
    console.error("[fetchOutcomeReports]", error);
    return [];
  }

  return (data ?? []).map((b: Record<string, unknown>) => {
    const profile = b.practitioner_profiles as unknown as {
      display_name: string | null;
      users: { full_name: string | null } | null;
    } | null;
    const patient = b.users as unknown as { full_name: string | null } | null;
    return {
      bookingId: b.id as string,
      orderNumber: (b.id as string).slice(0, 8).toUpperCase(),
      kind: b.outcome_report as OutcomeReport,
      note: (b.outcome_report_note as string | null) ?? "",
      reportedAt: (b.outcome_reported_at as string) ?? "",
      scheduledDate: b.scheduled_date as string,
      scheduledTime: String(b.scheduled_time ?? "").slice(0, 5),
      patientName: patient?.full_name ?? "",
      therapistName: profile?.users?.full_name || profile?.display_name || "",
      practitionerId: b.practitioner_id as string,
      price: Number(b.price_at_booking) || 0,
      paymentStatus: b.payment_status as string,
      usesPackage: Boolean(b.patient_package_id),
      cancellationReason: (b.cancellation_reason as string | null) ?? "",
      qrScannedAt: (b.qr_scanned_at as string | null) ?? null,
      status: b.status as string,
    };
  });
}

/**
 * Approve or reject one report. Exactly-once: the update is conditioned on the
 * report still being pending, so a second admin (or a double click) changes
 * nothing. Every decision is written to `admin_booking_actions` —
 * action "outcome_review", from the report's kind to the decision, with the
 * admin's note as the reason.
 */
export async function reviewOutcomeReport(
  bookingId: string,
  decision: "approved" | "rejected",
  note?: string
): Promise<{ success: boolean; error?: string }> {
  const actingAdmin = await requireAdmin();
  const t = await getTranslations("actionErrors");
  const tLife = await getTranslations("bookingLifecycle.errors");
  if (decision !== "approved" && decision !== "rejected") {
    return { success: false, error: tLife("reviewFailed") };
  }
  const trimmedNote = (note ?? "").trim().slice(0, 1000);

  const admin = createAdminClient();
  const { data: booking } = await admin
    .from("bookings")
    .select(
      "id, status, patient_id, practitioner_id, scheduled_date, scheduled_time, qr_scanned_at, outcome_report, outcome_review_status"
    )
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking) return { success: false, error: t("bookingNotFound") };
  if (booking.outcome_review_status !== "pending" || !booking.outcome_report) {
    return { success: false, error: tLife("reportAlreadyReviewed") };
  }
  const kind = booking.outcome_report as OutcomeReport;
  const sessionReport = kind === "attended" || kind === "no_show";

  // A session report can only complete a session that is still confirmed (or
  // that a late QR scan already completed). One cancelled in the meantime has
  // to be rejected instead — approving it would make a cancelled session payable.
  if (
    decision === "approved" &&
    sessionReport &&
    booking.status !== "confirmed" &&
    booking.status !== "completed"
  ) {
    return { success: false, error: tLife("reportBookingChanged") };
  }
  const completes = decision === "approved" && sessionReport && booking.status === "confirmed";

  const now = new Date().toISOString();
  let claim = admin
    .from("bookings")
    .update({
      outcome_review_status: decision,
      outcome_reviewed_at: now,
      outcome_reviewed_by: actingAdmin.id,
      ...(completes ? { status: "completed" } : {}),
      updated_at: now,
    })
    .eq("id", bookingId)
    .eq("outcome_review_status", "pending");
  if (completes) claim = claim.eq("status", "confirmed");
  const { data: claimed, error } = await claim.select("id");
  if (error) return { success: false, error: tLife("reviewFailed") };
  if (!claimed || claimed.length === 0) {
    return { success: false, error: tLife("reportAlreadyReviewed") };
  }

  const { error: auditError } = await admin.from("admin_booking_actions").insert({
    booking_id: bookingId,
    admin_id: actingAdmin.id,
    action: "outcome_review",
    from_value: kind,
    to_value: decision,
    reason: trimmedNote || null,
  });
  if (auditError) console.error("[reviewOutcomeReport] audit insert failed:", auditError, { bookingId });

  // Terms §6.2 — an approved manual report stands in for the scan, so the
  // patient gets the survey the scan would have sent (~2 hours later). Not when
  // a late scan already sent it. No-op without INNGEST_EVENT_KEY.
  if (decision === "approved" && kind === "attended" && !booking.qr_scanned_at) {
    try {
      await inngest.send({
        name: "booking/qr.scanned",
        data: { bookingId, source: "manual_report" },
      });
    } catch (err) {
      console.error("[reviewOutcomeReport] inngest send failed:", err);
    }
  }
  // Client notes 2026-10-04 (part 3) — this approval is what completed the
  // treatment: the first-treatment and package-finished emails
  // (lib/inngest/lifecycle-emails.ts). A late scan that completed it already
  // sent the same event.
  if (completes && kind === "attended") {
    await emitLifecycleEvent({ name: "booking/completed", data: { bookingId, source: "manual_report" } });
  }

  try {
    const parties = await loadBookingParties(
      booking.patient_id as string,
      booking.practitioner_id as string
    );
    const base = {
      bookingId,
      scheduledDate: booking.scheduled_date as string,
      scheduledTime: String(booking.scheduled_time).slice(0, 5),
    };
    const rows: { user_id: string; type: string; payload: Record<string, unknown> }[] = [];
    if (parties.practitioner.userId) {
      rows.push({
        user_id: parties.practitioner.userId,
        type: "outcome_report_reviewed",
        payload: { ...base, kind, decision, note: trimmedNote, patientName: parties.patient.name },
      });
    }
    // The patient learns why the session wasn't refunded.
    if (decision === "approved" && kind === "no_show") {
      rows.push({
        user_id: booking.patient_id as string,
        type: "booking_no_show_recorded",
        payload: { ...base, practitionerName: parties.practitioner.name },
      });
    }
    if (rows.length > 0) await admin.from("notifications").insert(rows);
  } catch (err) {
    console.error("[reviewOutcomeReport] notification failed:", err);
  }

  return { success: true };
}
