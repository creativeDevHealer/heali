import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { offsetsCoveredBy, type PayoutOffset } from "./offsets";

/**
 * Offsets — Therapist Agreement §7.5 — the database side. A fixed amount a
 * therapist owes Heali, deducted from their next payout; one row per offset in
 * `payout_adjustments`, never deleted.
 *
 * "Their next payout" is the next time an admin marks sessions of theirs paid.
 * Open offsets are deducted then, by the rule in ./offsets.ts, and stamped with
 * the same instant as those sessions' `paid_out_at` — which is what lets "undo"
 * put them back.
 *
 * Callers are responsible for checking admin rights.
 */

type Admin = ReturnType<typeof createAdminClient>;

const round2 = (n: number) => Math.round(n * 100) / 100;

const OFFSET_COLUMNS =
  "id, practitioner_id, amount, reason, created_at, applied_at, released_at, release_reason";

export function toOffset(row: Record<string, unknown>): PayoutOffset {
  return {
    id: row.id as string,
    practitionerId: row.practitioner_id as string,
    amount: Number(row.amount) || 0,
    reason: (row.reason as string) ?? "",
    createdAt: row.created_at as string,
    appliedAt: (row.applied_at as string) ?? null,
    releasedAt: (row.released_at as string) ?? null,
    releaseReason: (row.release_reason as string) ?? null,
  };
}

/** Offsets not yet deducted or withdrawn, oldest first. Every therapist's when no ids are given. */
export async function fetchOpenOffsets(practitionerIds?: string[]): Promise<PayoutOffset[]> {
  if (practitionerIds && practitionerIds.length === 0) return [];
  let query = createAdminClient()
    .from("payout_adjustments")
    .select(OFFSET_COLUMNS)
    .is("applied_at", null)
    .is("released_at", null)
    .order("created_at", { ascending: true });
  if (practitionerIds) query = query.in("practitioner_id", practitionerIds);
  const { data } = await query;
  return ((data ?? []) as Record<string, unknown>[]).map(toOffset);
}

/** One therapist's offsets in every state, newest first. */
export async function fetchOffsetsFor(practitionerId: string, limit = 50): Promise<PayoutOffset[]> {
  const { data } = await createAdminClient()
    .from("payout_adjustments")
    .select(OFFSET_COLUMNS)
    .eq("practitioner_id", practitionerId)
    .order("created_at", { ascending: false })
    .limit(limit);
  return ((data ?? []) as Record<string, unknown>[]).map(toOffset);
}

/**
 * Deduct open offsets from a payment that was just recorded. `grossByPractitioner`
 * is what each therapist was paid in that batch, before offsets. Returns the
 * total deducted per therapist.
 */
export async function applyOffsets(
  admin: Admin,
  args: { grossByPractitioner: Map<string, number>; at: string; by: string }
): Promise<Map<string, number>> {
  const deducted = new Map<string, number>();
  const ids = [...args.grossByPractitioner.keys()];
  const open = await fetchOpenOffsets(ids);
  if (open.length === 0) return deducted;

  const toApply: PayoutOffset[] = [];
  for (const practitionerId of ids) {
    const theirs = open.filter((o) => o.practitionerId === practitionerId);
    const covered = offsetsCoveredBy(theirs, args.grossByPractitioner.get(practitionerId) ?? 0);
    if (covered.length === 0) continue;
    toApply.push(...covered);
    deducted.set(practitionerId, round2(covered.reduce((s, o) => s + o.amount, 0)));
  }
  if (toApply.length === 0) return deducted;

  // Conditioned on still being open, so two admins paying at once can't both
  // deduct the same offset.
  const { error } = await admin
    .from("payout_adjustments")
    .update({ applied_at: args.at, applied_by: args.by, updated_at: args.at })
    .in("id", toApply.map((o) => o.id))
    .is("applied_at", null)
    .is("released_at", null);
  if (error) {
    console.error("[applyOffsets] update failed:", error);
    return new Map();
  }
  return deducted;
}

/**
 * Put back the offsets a payment deducted, once none of the sessions paid in it
 * is still marked paid. `paidOutAt` is the instant that payment was stamped with.
 */
export async function revertOffsets(
  admin: Admin,
  args: { practitionerId: string; paidOutAt: string }
): Promise<void> {
  const { count } = await admin
    .from("bookings")
    .select("id", { count: "exact", head: true })
    .eq("practitioner_id", args.practitionerId)
    .eq("paid_out_at", args.paidOutAt);
  if ((count ?? 0) > 0) return;

  const { error } = await admin
    .from("payout_adjustments")
    .update({ applied_at: null, applied_by: null, updated_at: new Date().toISOString() })
    .eq("practitioner_id", args.practitionerId)
    .eq("applied_at", args.paidOutAt);
  if (error) console.error("[revertOffsets] update failed:", error);
}

/**
 * An in-app notification to the therapist behind a practitioner profile.
 * Structured data only — the panel writes the sentence in the reader's language.
 * Best-effort: the action it reports has already happened.
 */
export async function notifyTherapist(
  admin: Admin,
  practitionerId: string,
  type: string,
  payload: Record<string, unknown>
): Promise<void> {
  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("user_id")
    .eq("id", practitionerId)
    .maybeSingle();
  if (!profile?.user_id) return;
  const { error } = await admin.from("notifications").insert({
    user_id: profile.user_id,
    type,
    payload,
  });
  if (error) console.error(`[notifyTherapist] ${type} failed:`, error);
}
