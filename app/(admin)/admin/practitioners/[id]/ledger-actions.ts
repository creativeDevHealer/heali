"use server";

import { getLocale } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { TAXONOMY_NAME_COLUMNS, localisedNameMap } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { deriveBookingStatus, type DisplayBookingStatus } from "@/lib/bookings/derive-status";
import { fetchPayoutSettings, payoutForBooking, vatStatusOf } from "@/lib/payouts/amounts";
import { PAYOUT_ELIGIBILITY_COLUMNS, isEarned } from "@/lib/payouts/eligibility";
import type { TreatmentPayoutState } from "../../treatments/actions";

export interface PractitionerLedgerBooking {
  id: string;
  patientId: string;
  patientName: string;
  scheduledDate: string;
  scheduledTime: string;
  domainName: string;
  status: DisplayBookingStatus;
  price: number;
  /** The patient's side: charged, paid from a package, refunded… */
  paymentStatus: string;
  /** The therapist's side — the same states as the admin treatments list. */
  payoutState: TreatmentPayoutState;
  payout: number;
  paidOutAt: string | null;
  holdReason: string | null;
}

export interface PractitionerLedgerPatient {
  id: string;
  name: string;
  email: string;
  /** Sessions booked with this therapist that weren't cancelled or declined. */
  treatments: number;
  /** The latest of those on or before today; null when all are still ahead. */
  lastVisit: string | null;
}

export interface PractitionerLedger {
  bookings: PractitionerLedgerBooking[];
  patients: PractitionerLedgerPatient[];
}

/** Statuses that mean the session is not going to happen. */
const DEAD_STATUSES = new Set(["canceled", "declined"]);

/**
 * A therapist's linked treatments and patients — Admin Panel Requirements §7.
 * Every treatment with its payment and payout state, and every patient with
 * how many treatments they had and when they last came; both link to the admin
 * patient page.
 */
export async function fetchPractitionerLedger(practitionerId: string): Promise<PractitionerLedger> {
  await requireAdmin();
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;

  const [{ data: rows, error }, { data: domains }, { data: bank }, settings] = await Promise.all([
    admin
      .from("bookings")
      .select(`
        id, patient_id, scheduled_date, scheduled_time, status, payment_status, price_at_booking,
        patient_package_id, domain_id, paid_out_at, ${PAYOUT_ELIGIBILITY_COLUMNS},
        patient:users!patient_id ( full_name, email )
      `)
      .eq("practitioner_id", practitionerId)
      .order("scheduled_date", { ascending: false }),
    admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS),
    admin.from("practitioner_bank_details").select("vat_status").eq("practitioner_id", practitionerId).maybeSingle(),
    fetchPayoutSettings(),
  ]);
  if (error) {
    console.error("[fetchPractitionerLedger] query failed:", error);
    throw new Error("ledger_load_failed");
  }
  const domainNames = localisedNameMap(domains ?? [], locale);
  const vatStatus = vatStatusOf(bank?.vat_status);
  const today = new Date().toISOString().slice(0, 10);

  const patients = new Map<string, PractitionerLedgerPatient>();
  const bookings = ((rows ?? []) as Record<string, unknown>[]).map((b) => {
    const patient = b.patient as { full_name: string | null; email: string | null } | null;
    const earned = isEarned(b);
    const patientId = b.patient_id as string;
    const scheduledDate = b.scheduled_date as string;
    const status = b.status as string;

    const entry =
      patients.get(patientId) ??
      (() => {
        const fresh: PractitionerLedgerPatient = {
          id: patientId,
          name: patient?.full_name ?? "—",
          email: patient?.email ?? "",
          treatments: 0,
          lastVisit: null,
        };
        patients.set(patientId, fresh);
        return fresh;
      })();
    if (!DEAD_STATUSES.has(status)) {
      entry.treatments += 1;
      if (scheduledDate <= today && (!entry.lastVisit || scheduledDate > entry.lastVisit)) {
        entry.lastVisit = scheduledDate;
      }
    }

    return {
      id: b.id as string,
      patientId,
      patientName: patient?.full_name ?? "—",
      scheduledDate,
      scheduledTime: (b.scheduled_time as string) ?? "",
      domainName: domainNames.get(b.domain_id as string) ?? "—",
      status: deriveBookingStatus({ status, qrScannedAt: b.qr_scanned_at as string | null }),
      price: Number(b.price_at_booking) || 0,
      paymentStatus: (b.payment_status as string) ?? "",
      payoutState: (b.paid_out_at
        ? "paid"
        : b.payout_held_at
          ? "held"
          : earned
            ? "owed"
            : "none") as TreatmentPayoutState,
      payout: earned || b.paid_out_at ? payoutForBooking(b, settings, vatStatus) : 0,
      paidOutAt: (b.paid_out_at as string) ?? null,
      holdReason: (b.payout_hold_reason as string) ?? null,
    };
  });

  return {
    bookings,
    patients: [...patients.values()]
      // Patients whose every booking was cancelled still appear, last.
      .sort(
        (a, b) =>
          (b.lastVisit ?? "").localeCompare(a.lastVisit ?? "") ||
          b.treatments - a.treatments ||
          a.name.localeCompare(b.name)
      ),
  };
}
