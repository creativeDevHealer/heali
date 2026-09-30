"use server";

import { getLocale } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { TAXONOMY_NAME_COLUMNS, localisedNameMap } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { deriveBookingStatus, type DisplayBookingStatus } from "@/lib/bookings/derive-status";
import { fetchPayoutSettings, fetchVatStatuses, payoutForBooking } from "@/lib/payouts/amounts";
import { PAYOUT_ELIGIBILITY_COLUMNS, isEarned } from "@/lib/payouts/eligibility";

/**
 * Where a session stands with the therapist's payout:
 *  - "paid"  — marked paid out;
 *  - "owed"  — payable and waiting to be paid;
 *  - "held"  — on hold (Agreement §7.4), whatever else is true of it;
 *  - "none"  — not payable (yet): not verified, not approved, cancelled…
 */
export type TreatmentPayoutState = "paid" | "owed" | "held" | "none";

export interface AdminTreatmentRow {
  id: string;
  patientId: string;
  patientName: string;
  practitionerId: string;
  practitionerName: string;
  domain: string;
  domainId: string;
  scheduledDate: string;
  status: DisplayBookingStatus;
  price: number;
  paymentStatus: string;
  payoutState: TreatmentPayoutState;
  /** What the therapist is paid for it; 0 when not payable. */
  payout: number;
  paidOutAt: string | null;
  holdReason: string | null;
}

/** Same row cap the page always had — the list is a working view, not an archive. */
const ROW_LIMIT = 500;

/**
 * The admin treatments list (#76), with each session's payout state so the
 * admin can approve payment for many at once (client notes 2026-09-28 §1).
 * Read with the service-role client because the amount depends on the
 * therapist's VAT status, which lives in an admin-only table.
 */
export async function fetchAdminTreatments(): Promise<AdminTreatmentRow[]> {
  await requireAdmin();
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;

  const { data, error } = await admin
    .from("bookings")
    .select(`
      id, patient_id, practitioner_id, scheduled_date, status, payment_status, price_at_booking,
      patient_package_id, domain_id, paid_out_at, ${PAYOUT_ELIGIBILITY_COLUMNS},
      patient:users!patient_id ( full_name ),
      practitioner_profiles!inner ( display_name, users!inner ( full_name ) )
    `)
    .order("scheduled_date", { ascending: false })
    .limit(ROW_LIMIT);
  if (error) {
    console.error("[fetchAdminTreatments] query failed:", error);
    throw new Error("treatments_load_failed");
  }
  const rows = (data ?? []) as Record<string, unknown>[];

  const domainIds = [...new Set(rows.map((b) => b.domain_id as string).filter(Boolean))];
  const practitionerIds = [...new Set(rows.map((b) => b.practitioner_id as string))];
  const [{ data: domains }, settings, vatStatuses] = await Promise.all([
    domainIds.length > 0
      ? admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).in("id", domainIds)
      : Promise.resolve({ data: [] }),
    fetchPayoutSettings(),
    fetchVatStatuses(practitionerIds),
  ]);
  const domainMap = localisedNameMap(domains ?? [], locale);

  return rows.map((b) => {
    const patient = b.patient as { full_name: string } | null;
    const profile = b.practitioner_profiles as unknown as {
      display_name: string | null;
      users: { full_name: string } | null;
    };
    const practitionerId = b.practitioner_id as string;
    const earned = isEarned(b);
    const payoutState: TreatmentPayoutState = b.paid_out_at
      ? "paid"
      : b.payout_held_at
        ? "held"
        : earned
          ? "owed"
          : "none";
    return {
      id: b.id as string,
      patientId: b.patient_id as string,
      patientName: patient?.full_name ?? "",
      practitionerId,
      practitionerName: profile?.users?.full_name || profile?.display_name || "",
      domain: domainMap.get(b.domain_id as string) ?? "",
      domainId: (b.domain_id as string) ?? "",
      scheduledDate: b.scheduled_date as string,
      // #76 — admin sees the same statuses the therapist does, including
      // "Verified" once the patient has scanned the QR.
      status: deriveBookingStatus({
        status: b.status as string,
        qrScannedAt: b.qr_scanned_at as string | null,
      }),
      price: Number(b.price_at_booking || 0),
      paymentStatus: (b.payment_status as string) ?? "",
      payoutState,
      payout:
        earned || b.paid_out_at
          ? payoutForBooking(b, settings, vatStatuses.get(practitionerId) ?? "unknown")
          : 0,
      paidOutAt: (b.paid_out_at as string) ?? null,
      holdReason: (b.payout_hold_reason as string) ?? null,
    };
  });
}
