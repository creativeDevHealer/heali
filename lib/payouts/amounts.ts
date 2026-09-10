import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * What Heali owes a therapist for a session, and when — the one place the
 * payout rule lives (admin requirements, 2026-09: financial dashboard and
 * payouts view).
 *
 * Until now every payout screen summed the full session price, although the
 * platform already defines two therapist pricing models (therapist notes
 * #12–#15): the percentage model pays the therapist a share of the price, and
 * the package model pays a fixed amount per package session. Both figures live
 * in `platform_settings` and are edited from /admin/finance.
 */

export interface PayoutSettings {
  /** The therapist's share of a paid session, in percent. */
  therapistSharePercent: number;
  /** The fixed amount per session paid out of a package. */
  packageSessionPayout: number;
  /** "שוטף + X" — days after the end of the treatment month. */
  payoutTermsDays: number;
}

export const PAYOUT_DEFAULTS: PayoutSettings = {
  therapistSharePercent: 70,
  packageSessionPayout: 150,
  payoutTermsDays: 40,
};

const KEYS: Record<keyof PayoutSettings, string> = {
  therapistSharePercent: "percentage_therapist_share",
  packageSessionPayout: "package_session_payout",
  payoutTermsDays: "payout_terms_days",
};

/** A session owes the therapist once it happened and its money came in. */
export const PAYABLE_BOOKING_STATUS = "completed";
/** "charged" — paid by card; "paid" — a session drawn from a package. */
export const PAYABLE_PAYMENT_STATUSES = ["charged", "paid"] as const;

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
    therapistSharePercent: read("therapistSharePercent"),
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

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The amount owed to the therapist for one session. */
export function payoutForBooking(
  booking: { price_at_booking?: unknown; patient_package_id?: unknown },
  settings: PayoutSettings
): number {
  if (booking.patient_package_id) return settings.packageSessionPayout;
  return round2((Number(booking.price_at_booking) || 0) * (settings.therapistSharePercent / 100));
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
