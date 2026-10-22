import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingColumnError } from "@/lib/supabase/schema-errors";

/**
 * Credit validity — client notes 2026-10-20 §8: business benefits (Heali Gifts
 * and Heali Monthly) are valid for two years from allocation; balances
 * accumulate in full; cancelling a monthly plan never touches credit already
 * allocated.
 *
 * `credits.expires_at` carries the date (null = never expires, which is every
 * credit that isn't a business benefit). Everything that reads, spends or
 * hands back credit goes through here, so the rule is applied in one place:
 *   - spending takes the soonest-expiring credit first and never an expired one;
 *   - a split or restored credit keeps the expiry of the credit it came from;
 *   - lib/inngest/credit-expiry.ts marks past-expiry credit 'expired' daily,
 *     and until it runs the code already treats it as unusable.
 *
 * db/migrations/2026-10-credit-expiry.sql adds the columns and is applied
 * after the deploy, so every read and write here falls back to the previous
 * behaviour (no expiry) while the columns don't exist yet.
 */

export const B2B_CREDIT_VALIDITY_YEARS = 2;

/** When a business benefit allocated at `allocatedAt` stops being usable. */
export function b2bCreditExpiry(allocatedAt: Date | string = new Date()): string {
  const date = new Date(allocatedAt);
  date.setFullYear(date.getFullYear() + B2B_CREDIT_VALIDITY_YEARS);
  return date.toISOString();
}

export function isCreditExpired(expiresAt: string | null | undefined, now: Date = new Date()): boolean {
  return Boolean(expiresAt) && new Date(expiresAt as string).getTime() <= now.getTime();
}

/** One part of what paid for a booking — stored on `bookings.applied_credits`. */
export interface AppliedCreditPart {
  amount: number;
  expiresAt: string | null;
}

export interface UsableCredit {
  id: string;
  amount: number;
  expiresAt: string | null;
}

/**
 * A patient's spendable credit: active, not past its expiry, soonest-expiring
 * first (so a benefit is used before it lapses), then oldest first.
 *
 * `client` is whichever client the caller already reads credits with — the
 * patient's own (RLS-scoped) or the service role.
 */
export async function fetchUsableCredits(
  client: SupabaseClient,
  patientId: string
): Promise<UsableCredit[]> {
  let rows: Record<string, unknown>[] = [];
  const withExpiry = await client
    .from("credits")
    .select("id, amount, expires_at, created_at")
    .eq("patient_id", patientId)
    .eq("status", "active")
    .order("created_at", { ascending: true });
  if (withExpiry.error && isMissingColumnError(withExpiry.error)) {
    const legacy = await client
      .from("credits")
      .select("id, amount, created_at")
      .eq("patient_id", patientId)
      .eq("status", "active")
      .order("created_at", { ascending: true });
    rows = (legacy.data ?? []) as Record<string, unknown>[];
  } else {
    rows = (withExpiry.data ?? []) as Record<string, unknown>[];
  }

  const now = new Date();
  return rows
    .map((row) => ({
      id: row.id as string,
      amount: Number(row.amount),
      expiresAt: (row.expires_at as string | null | undefined) ?? null,
      createdAt: row.created_at as string,
    }))
    .filter((credit) => !isCreditExpired(credit.expiresAt, now))
    .sort((a, b) => {
      // Expiring credit first, earliest date first; credit with no expiry last.
      if (a.expiresAt !== b.expiresAt) {
        if (!a.expiresAt) return 1;
        if (!b.expiresAt) return -1;
        return a.expiresAt.localeCompare(b.expiresAt);
      }
      return a.createdAt.localeCompare(b.createdAt);
    })
    .map(({ id, amount, expiresAt }) => ({ id, amount, expiresAt }));
}

/** The spendable balance — what the booking summary offers to apply. */
export async function usableCreditBalance(client: SupabaseClient, patientId: string): Promise<number> {
  const credits = await fetchUsableCredits(client, patientId);
  return Number(credits.reduce((sum, credit) => sum + credit.amount, 0).toFixed(2));
}

type CreditRow = {
  patient_id: string;
  amount: number | string;
  status?: string;
  source_booking_id?: string | null;
  expires_at?: string | null;
};

/**
 * Insert credit rows. Before the expiry migration has run the column doesn't
 * exist, and the insert is retried without it rather than losing the credit.
 */
export async function insertCredits<T extends CreditRow>(
  client: SupabaseClient,
  rows: T[],
  select?: string
): Promise<{ data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null }> {
  const run = (payload: CreditRow[]) => {
    const query = client.from("credits").insert(payload);
    return select ? query.select(select) : query;
  };
  const first = await run(rows);
  if (first.error && isMissingColumnError(first.error)) {
    const stripped = rows.map((row) => {
      const { expires_at: _drop, ...rest } = row;
      void _drop;
      return rest;
    });
    const retry = await run(stripped);
    return { data: (retry.data as Record<string, unknown>[] | null) ?? null, error: retry.error };
  }
  return { data: (first.data as Record<string, unknown>[] | null) ?? null, error: first.error };
}

/**
 * Hand credit back — a cancelled booking, or one whose payment page never
 * opened. One row per distinct expiry, each keeping the date it had, so an
 * expiring benefit never comes back as credit that lasts forever. A part whose
 * date has already passed comes back too, and the expiry job closes it.
 */
export async function restoreCreditParts(params: {
  patientId: string;
  parts: AppliedCreditPart[];
  sourceBookingId: string | null;
}): Promise<{ error: { code?: string; message?: string } | null }> {
  const byExpiry = new Map<string | null, number>();
  for (const part of params.parts) {
    if (!(part.amount > 0)) continue;
    byExpiry.set(part.expiresAt, (byExpiry.get(part.expiresAt) ?? 0) + part.amount);
  }
  if (byExpiry.size === 0) return { error: null };
  const { error } = await insertCredits(
    createAdminClient(),
    [...byExpiry.entries()].map(([expiresAt, amount]) => ({
      patient_id: params.patientId,
      amount: Number(amount.toFixed(2)),
      status: "active",
      source_booking_id: params.sourceBookingId,
      expires_at: expiresAt,
    }))
  );
  return { error };
}

/**
 * What paid for a booking, part by part — null when the booking predates the
 * record (or the column), in which case callers fall back to the single
 * `applied_credit_amount` with no expiry, exactly as before.
 */
export async function appliedCreditPartsOf(bookingId: string): Promise<AppliedCreditPart[] | null> {
  const { data, error } = await createAdminClient()
    .from("bookings")
    .select("applied_credits")
    .eq("id", bookingId)
    .maybeSingle();
  if (error || !data || !Array.isArray(data.applied_credits)) return null;
  return (data.applied_credits as { amount?: unknown; expiresAt?: unknown }[])
    .map((part) => ({
      amount: Number(part.amount) || 0,
      expiresAt: typeof part.expiresAt === "string" ? part.expiresAt : null,
    }))
    .filter((part) => part.amount > 0);
}
