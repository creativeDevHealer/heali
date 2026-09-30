import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * What Heali owes a therapist for a session, and when — the one place the
 * payout amount rule lives. Every payout screen (admin finance, payouts,
 * invoices, and the therapist's own income page) goes through here, so they
 * always agree. Which sessions are owed at all is ./eligibility.ts.
 *
 * The rule, as the client set it (2026-09-11):
 *  - An individual session: Heali keeps a commission of 25% of the price, and
 *    charges VAT on that commission. The therapist receives the rest.
 *  - A package session: a fixed ₪150. A VAT-registered therapist (עוסק מורשה,
 *    or a company) receives ₪150 + VAT; a VAT-exempt one (עוסק פטור) ₪150.
 *
 * The therapist's VAT status is what they chose in their profile
 * (`practitioner_bank_details.vat_status`). Until they choose, they are paid as
 * VAT-exempt — the lower amount — and the payouts screen flags them.
 *
 * The percentages and amounts live in `platform_settings` and are edited from
 * /admin/finance.
 */

export interface PayoutSettings {
  /** Heali's commission on an individual session, in percent of its price. */
  commissionPercent: number;
  /** The VAT rate, in percent. */
  vatPercent: number;
  /** The fixed amount per package session, before VAT. */
  packageSessionPayout: number;
  /** "שוטף + X" — days after the end of the treatment month. */
  payoutTermsDays: number;
}

export const PAYOUT_DEFAULTS: PayoutSettings = {
  commissionPercent: 25,
  vatPercent: 18,
  packageSessionPayout: 150,
  payoutTermsDays: 40,
};

const KEYS: Record<keyof PayoutSettings, string> = {
  commissionPercent: "heali_commission_percent",
  vatPercent: "vat_percent",
  packageSessionPayout: "package_session_payout",
  payoutTermsDays: "payout_terms_days",
};

// WHETHER a session is owed at all is not decided here — see
// lib/payouts/eligibility.ts (QR scan or an admin-approved report, never a
// therapist cancellation or an expired request, and not while on hold).

export type VatStatus = "exempt" | "registered" | "unknown";

/**
 * The stored `vat_status` as the payout rule reads it. A company (חברה בע"מ)
 * charges VAT exactly like a VAT-registered sole trader.
 */
export function vatStatusOf(raw: unknown): VatStatus {
  if (raw === "exempt") return "exempt";
  if (raw === "registered" || raw === "company") return "registered";
  return "unknown";
}

export async function fetchPayoutSettings(): Promise<PayoutSettings> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("platform_settings")
    .select("key, value")
    .in("key", Object.values(KEYS));
  const stored = new Map((data ?? []).map((r) => [r.key as string, Number(r.value)]));
  const read = (field: keyof PayoutSettings) => {
    const value = stored.get(KEYS[field]);
    return value !== undefined && Number.isFinite(value) ? value : PAYOUT_DEFAULTS[field];
  };
  return {
    commissionPercent: read("commissionPercent"),
    vatPercent: read("vatPercent"),
    packageSessionPayout: read("packageSessionPayout"),
    payoutTermsDays: read("payoutTermsDays"),
  };
}

/** Callers are responsible for checking admin rights. */
export async function writePayoutSettings(settings: PayoutSettings): Promise<boolean> {
  const admin = createAdminClient();
  const now = new Date().toISOString();
  const { error } = await admin.from("platform_settings").upsert(
    (Object.keys(KEYS) as (keyof PayoutSettings)[]).map((field) => ({
      key: KEYS[field],
      value: settings[field],
      updated_at: now,
    })),
    { onConflict: "key" }
  );
  return !error;
}

/**
 * Every therapist's VAT status, keyed by practitioner id. Therapists with no
 * row (or no choice made yet) are simply absent — read them as "unknown".
 */
export async function fetchVatStatuses(practitionerIds?: string[]): Promise<Map<string, VatStatus>> {
  const admin = createAdminClient();
  let query = admin.from("practitioner_bank_details").select("practitioner_id, vat_status");
  if (practitionerIds) {
    if (practitionerIds.length === 0) return new Map();
    query = query.in("practitioner_id", practitionerIds);
  }
  const { data } = await query;
  return new Map(
    (data ?? []).map((row) => [row.practitioner_id as string, vatStatusOf(row.vat_status)])
  );
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface PayoutBreakdown {
  /** The session price the patient was charged. */
  price: number;
  fromPackage: boolean;
  /** Heali's commission, before VAT. Zero for a package session. */
  commission: number;
  /** The VAT Heali charges on its commission. */
  commissionVat: number;
  /** VAT added to the therapist's amount (a package session, VAT-registered therapist). */
  vat: number;
  /** What is transferred to the therapist. */
  payout: number;
}

export function payoutBreakdown(
  booking: { price_at_booking?: unknown; patient_package_id?: unknown },
  settings: PayoutSettings,
  vatStatus: VatStatus
): PayoutBreakdown {
  const price = round2(Number(booking.price_at_booking) || 0);
  const vatRate = settings.vatPercent / 100;

  if (booking.patient_package_id) {
    const base = settings.packageSessionPayout;
    const vat = vatStatus === "registered" ? round2(base * vatRate) : 0;
    return { price, fromPackage: true, commission: 0, commissionVat: 0, vat, payout: round2(base + vat) };
  }

  const commission = round2(price * (settings.commissionPercent / 100));
  const commissionVat = round2(commission * vatRate);
  return {
    price,
    fromPackage: false,
    commission,
    commissionVat,
    vat: 0,
    payout: round2(Math.max(0, price - commission - commissionVat)),
  };
}

/** The amount owed to the therapist for one session. */
export function payoutForBooking(
  booking: { price_at_booking?: unknown; patient_package_id?: unknown },
  settings: PayoutSettings,
  vatStatus: VatStatus
): number {
  return payoutBreakdown(booking, settings, vatStatus).payout;
}

/**
 * When a session is due to be paid out: "שוטף + X" — the last day of the month
 * the treatment happened in, plus X days. YYYY-MM-DD in, YYYY-MM-DD out.
 */
export function payoutDueDate(scheduledDate: string, termsDays: number): string {
  const [year, month] = scheduledDate.split("-").map(Number);
  // Day 0 of the next month is the last day of this one.
  const due = new Date(Date.UTC(year, month, 0));
  due.setUTCDate(due.getUTCDate() + termsDays);
  return due.toISOString().slice(0, 10);
}
