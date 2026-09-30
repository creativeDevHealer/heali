"use server";

import ExcelJS from "exceljs";
import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { localisedName } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import {
  fetchPayoutSettings,
  fetchVatStatuses,
  payoutBreakdown,
  payoutDueDate,
  payoutForBooking,
  vatStatusOf,
  type VatStatus,
} from "@/lib/payouts/amounts";
import {
  PAYOUT_ELIGIBILITY_COLUMNS,
  earnedBasis,
  isPayable,
  whereEarned,
  type EarnedBasis,
} from "@/lib/payouts/eligibility";
import {
  applyOffsets,
  fetchOffsetsFor,
  fetchOpenOffsets,
  notifyTherapist,
  revertOffsets,
  toOffset,
} from "@/lib/payouts/adjustments";
import type { PayoutOffset } from "@/lib/payouts/offsets";

/**
 * Payouts — admin requirements, 2026-09 (section 4): everyone Heali has to pay,
 * organised by the month the treatments happened ("treatments performed in
 * August"), marked paid session by session or in bulk, and exportable to Excel.
 *
 * Which sessions appear is the payout eligibility rule in
 * lib/payouts/eligibility.ts: QR-verified, or an admin-approved attendance /
 * no-show / late-cancellation report; never one the therapist cancelled or that
 * expired. Sessions on hold (Agreement §7.4) are listed but not owed.
 *
 * Amounts follow the payout rule in lib/payouts/amounts.ts — the price less
 * Heali's commission and its VAT, or the fixed package-session amount (plus VAT
 * for a VAT-registered therapist) — never the full session price. Offsets
 * (Agreement §7.5) are deducted from a therapist's next payment.
 */

export interface PayoutSession {
  bookingId: string;
  patientName: string;
  scheduledDate: string;
  domainName: string;
  price: number;
  /** Heali's commission including its VAT; zero for a package session. */
  commission: number;
  /** VAT added to the therapist's amount (package session, VAT-registered). */
  vat: number;
  payout: number;
  paidWithPackage: boolean;
  dueDate: string;
  paidOutAt: string | null;
  /** QR scan, or the approved report that made the session payable. */
  basis: EarnedBasis;
  /** Agreement §7.4 — withheld while a dispute is looked into. */
  heldAt: string | null;
  holdReason: string | null;
}

export interface PayoutTherapistGroup {
  practitionerId: string;
  practitionerName: string;
  vatStatus: VatStatus;
  bankName: string;
  bankNumber: string;
  bankBranchNumber: string;
  bankAccountNumber: string;
  sessions: PayoutSession[];
  owed: number;
  paid: number;
  /** On hold in this month — not part of `owed` until released. */
  held: number;
}

export interface PayoutMonthGroup {
  /** YYYY-MM — the month the treatments were performed in. */
  month: string;
  therapists: PayoutTherapistGroup[];
  owed: number;
  paid: number;
  held: number;
}

export interface PayoutOffsetRow extends PayoutOffset {
  practitionerName: string;
}

export interface PayoutsView {
  months: PayoutMonthGroup[];
  /** Every treatment month that has payable sessions, newest first. */
  availableMonths: string[];
  termsDays: number;
  commissionPercent: number;
  vatPercent: number;
  /**
   * Offsets still to be deducted, every therapist, oldest first — deducted from
   * each one's next payment. With "include paid", the deducted and withdrawn
   * ones follow, newest first.
   */
  offsets: PayoutOffsetRow[];
}

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface MarkPaidResult extends ActionResult {
  /** The instant written to `paid_out_at` (null when undoing). */
  paidOutAt?: string | null;
  /** Sessions actually changed. */
  updated?: number;
  /** Sessions in the request that weren't payable (held, not earned, already paid). */
  skipped?: number;
  /** Offsets deducted from this payment, in total. */
  deducted?: number;
}

function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** `.in()` puts every id in the URL; a whole month can be hundreds of them. */
function chunk<T>(items: T[], size = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function loadPayouts(month: string, includePaid: boolean): Promise<PayoutsView> {
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;
  const settings = await fetchPayoutSettings();

  let query = whereEarned(
    admin
      .from("bookings")
      .select(`
        id, practitioner_id, price_at_booking, patient_package_id, scheduled_date, paid_out_at, domain_id,
        ${PAYOUT_ELIGIBILITY_COLUMNS},
        patient:users!patient_id ( full_name ),
        practitioner_profiles!inner ( display_name, users!inner ( full_name ) )
      `)
  ).order("scheduled_date", { ascending: true });
  if (month) {
    const { from, to } = monthBounds(month);
    query = query.gte("scheduled_date", from).lte("scheduled_date", to);
  }
  if (!includePaid) query = query.is("paid_out_at", null);

  const [{ data: bookings, error }, { data: allMonths }, { data: domains }, openOffsets] = await Promise.all([
    query,
    whereEarned(admin.from("bookings").select("scheduled_date, paid_out_at")),
    admin.from("treatment_domains").select("id, name, name_en"),
    fetchOpenOffsets(),
  ]);
  if (error) console.error("[loadPayouts] bookings query failed:", error);
  const rows = (bookings ?? []) as Record<string, unknown>[];

  // Bank details and VAT status live in an admin-only table. The VAT status
  // decides the amount, so it is read before anything is summed.
  const ids = [...new Set(rows.map((r) => r.practitioner_id as string))];
  const { data: banks } =
    ids.length > 0
      ? await admin
          .from("practitioner_bank_details")
          .select("practitioner_id, vat_status, bank_name, bank_account_number, bank_branch_number, bank_number")
          .in("practitioner_id", ids)
      : { data: [] };
  const bankById = new Map((banks ?? []).map((b) => [b.practitioner_id as string, b]));

  const domainName = new Map(
    (domains ?? []).map((d) => [d.id as string, localisedName(d as { name: string; name_en?: string | null }, locale)])
  );
  const nameById = new Map<string, string>();

  const months = new Map<string, PayoutMonthGroup>();
  for (const row of rows) {
    const basis = earnedBasis(row);
    if (!basis) continue;
    const monthKey = (row.scheduled_date as string).slice(0, 7);
    const group =
      months.get(monthKey) ??
      (() => {
        const fresh: PayoutMonthGroup = { month: monthKey, therapists: [], owed: 0, paid: 0, held: 0 };
        months.set(monthKey, fresh);
        return fresh;
      })();

    const profile = row.practitioner_profiles as unknown as {
      display_name: string | null;
      users: { full_name: string };
    };
    const practitionerId = row.practitioner_id as string;
    let therapist = group.therapists.find((t) => t.practitionerId === practitionerId);
    if (!therapist) {
      const bank = bankById.get(practitionerId);
      therapist = {
        practitionerId,
        practitionerName: profile.users?.full_name || profile.display_name || "—",
        vatStatus: vatStatusOf(bank?.vat_status),
        bankName: (bank?.bank_name as string) ?? "",
        bankNumber: (bank?.bank_number as string) ?? "",
        bankBranchNumber: (bank?.bank_branch_number as string) ?? "",
        bankAccountNumber: (bank?.bank_account_number as string) ?? "",
        sessions: [],
        owed: 0,
        paid: 0,
        held: 0,
      };
      nameById.set(practitionerId, therapist.practitionerName);
      group.therapists.push(therapist);
    }

    const amounts = payoutBreakdown(row, settings, therapist.vatStatus);
    const paidOutAt = (row.paid_out_at as string) ?? null;
    const heldAt = (row.payout_held_at as string) ?? null;
    therapist.sessions.push({
      bookingId: row.id as string,
      patientName: (row.patient as { full_name: string } | null)?.full_name ?? "—",
      scheduledDate: row.scheduled_date as string,
      domainName: domainName.get(row.domain_id as string) ?? "—",
      price: amounts.price,
      commission: round2(amounts.commission + amounts.commissionVat),
      vat: amounts.vat,
      payout: amounts.payout,
      paidWithPackage: amounts.fromPackage,
      dueDate: payoutDueDate(row.scheduled_date as string, settings.payoutTermsDays),
      paidOutAt,
      basis,
      heldAt,
      holdReason: heldAt ? ((row.payout_hold_reason as string) ?? null) : null,
    });
    if (paidOutAt) {
      therapist.paid += amounts.payout;
      group.paid += amounts.payout;
    } else if (heldAt) {
      // §7.4 — only the amount in dispute waits; the rest of the month is owed.
      therapist.held += amounts.payout;
      group.held += amounts.payout;
    } else {
      therapist.owed += amounts.payout;
      group.owed += amounts.payout;
    }
  }

  const sortedMonths = [...months.values()]
    .map((m) => ({
      ...m,
      owed: round2(m.owed),
      paid: round2(m.paid),
      held: round2(m.held),
      therapists: m.therapists
        .map((t) => ({ ...t, owed: round2(t.owed), paid: round2(t.paid), held: round2(t.held) }))
        .sort((a, b) => b.owed - a.owed || a.practitionerName.localeCompare(b.practitionerName)),
    }))
    .sort((a, b) => b.month.localeCompare(a.month));

  const availableMonths = [
    ...new Set(
      ((allMonths ?? []) as { scheduled_date: string; paid_out_at: string | null }[])
        .filter((b) => includePaid || !b.paid_out_at)
        .map((b) => b.scheduled_date.slice(0, 7))
    ),
  ].sort((a, b) => b.localeCompare(a));

  // Offsets are the therapist's, not a month's, so they're listed once for the
  // whole screen. The deducted and withdrawn ones only with "include paid".
  const closedOffsets: PayoutOffset[] = [];
  if (includePaid) {
    const { data: closed } = await admin
      .from("payout_adjustments")
      .select("id, practitioner_id, amount, reason, created_at, applied_at, released_at, release_reason")
      .or("applied_at.not.is.null,released_at.not.is.null")
      .order("created_at", { ascending: false })
      .limit(200);
    closedOffsets.push(...((closed ?? []) as Record<string, unknown>[]).map(toOffset));
  }
  const allOffsets = [...openOffsets, ...closedOffsets];
  const unnamed = [...new Set(allOffsets.map((o) => o.practitionerId).filter((id) => !nameById.has(id)))];
  if (unnamed.length > 0) {
    const { data: profiles } = await admin
      .from("practitioner_profiles")
      .select("id, display_name, users!inner ( full_name )")
      .in("id", unnamed);
    for (const p of (profiles ?? []) as Record<string, unknown>[]) {
      const owner = p.users as unknown as { full_name: string | null } | null;
      nameById.set(p.id as string, owner?.full_name || (p.display_name as string) || "—");
    }
  }

  return {
    months: sortedMonths,
    availableMonths,
    termsDays: settings.payoutTermsDays,
    commissionPercent: settings.commissionPercent,
    vatPercent: settings.vatPercent,
    offsets: allOffsets.map((o) => ({ ...o, practitionerName: nameById.get(o.practitionerId) ?? "—" })),
  };
}

/** `month` is YYYY-MM, or "" for every month. */
export async function fetchPayouts(params: { month: string; includePaid: boolean }): Promise<PayoutsView> {
  await requireAdmin();
  return loadPayouts(params.month, params.includePaid);
}

/**
 * Mark sessions paid (or undo it) — client notes 2026-09-28 §1. One call for one
 * session, a hand-picked set, a whole therapist or a whole treatment month, so a
 * month's payments are approved in one click rather than one row at a time.
 *
 * Only payable sessions are marked: one that is on hold, isn't earned, or was
 * already paid is skipped and counted, never silently paid. Every session
 * changed gets its own row in admin_booking_actions. Marking paid deducts the
 * therapists' open offsets; undoing the whole payment puts them back.
 */
export async function setSessionsPaid(bookingIds: string[], paid: boolean): Promise<MarkPaidResult> {
  const t = await getTranslations("actionErrors");
  const tp = await getTranslations("adminPlus");
  const actingAdmin = await requireAdmin();
  const ids = [...new Set(bookingIds)];
  if (ids.length === 0) return { success: false, error: t("noSessionsToMark") };
  const admin = createAdminClient();

  const rows: Record<string, unknown>[] = [];
  for (const part of chunk(ids)) {
    const { data, error } = await admin
      .from("bookings")
      .select(`id, practitioner_id, price_at_booking, patient_package_id, paid_out_at, ${PAYOUT_ELIGIBILITY_COLUMNS}`)
      .in("id", part);
    if (error) {
      console.error("[setSessionsPaid] read failed:", error);
      return { success: false, error: t("payoutMarkFailed") };
    }
    rows.push(...((data ?? []) as Record<string, unknown>[]));
  }

  if (!paid) return undoSessionsPaid(admin, rows, ids.length, actingAdmin.id);

  const payable = rows.filter((r) => isPayable(r) && !r.paid_out_at);
  if (payable.length === 0) return { success: false, error: tp("errors.nothingPayable") };

  const at = new Date().toISOString();
  const updatedIds: string[] = [];
  for (const part of chunk(payable.map((r) => r.id as string))) {
    // Conditioned on the session still being unpaid and not held, so a second
    // admin, a retry, or a hold placed a moment ago can't be paid over.
    const { data, error } = await admin
      .from("bookings")
      .update({ paid_out_at: at })
      .in("id", part)
      .is("paid_out_at", null)
      .is("payout_held_at", null)
      .select("id");
    if (error) {
      console.error("[setSessionsPaid] update failed:", error);
      if (updatedIds.length === 0) return { success: false, error: t("payoutMarkFailed") };
      break;
    }
    updatedIds.push(...(data ?? []).map((r) => r.id as string));
  }
  if (updatedIds.length === 0) return { success: false, error: tp("errors.nothingPayable") };

  const { error: auditError } = await admin.from("admin_booking_actions").insert(
    updatedIds.map((id) => ({
      booking_id: id,
      admin_id: actingAdmin.id,
      action: "payout_paid",
      from_value: null,
      to_value: at,
      reason: null,
    }))
  );
  if (auditError) console.error("[setSessionsPaid] audit insert failed:", auditError);

  // What each therapist was just paid, before offsets — the figure offsets are
  // deducted from.
  const updated = new Set(updatedIds);
  const paidRows = payable.filter((r) => updated.has(r.id as string));
  const practitionerIds = [...new Set(paidRows.map((r) => r.practitioner_id as string))];
  const [settings, vatStatuses] = await Promise.all([fetchPayoutSettings(), fetchVatStatuses(practitionerIds)]);
  const gross = new Map<string, number>();
  for (const r of paidRows) {
    const id = r.practitioner_id as string;
    gross.set(id, round2((gross.get(id) ?? 0) + payoutForBooking(r, settings, vatStatuses.get(id) ?? "unknown")));
  }
  const deducted = await applyOffsets(admin, { grossByPractitioner: gross, at, by: actingAdmin.id });

  return {
    success: true,
    paidOutAt: at,
    updated: updatedIds.length,
    skipped: ids.length - updatedIds.length,
    deducted: round2([...deducted.values()].reduce((s, n) => s + n, 0)),
  };
}

async function undoSessionsPaid(
  admin: ReturnType<typeof createAdminClient>,
  rows: Record<string, unknown>[],
  requested: number,
  adminId: string
): Promise<MarkPaidResult> {
  const t = await getTranslations("actionErrors");
  const paidRows = rows.filter((r) => r.paid_out_at);
  if (paidRows.length === 0) return { success: false, error: t("noSessionsToMark") };

  const updatedIds: string[] = [];
  for (const part of chunk(paidRows.map((r) => r.id as string))) {
    const { data, error } = await admin
      .from("bookings")
      .update({ paid_out_at: null })
      .in("id", part)
      .not("paid_out_at", "is", null)
      .select("id");
    if (error) {
      console.error("[setSessionsPaid] undo failed:", error);
      if (updatedIds.length === 0) return { success: false, error: t("payoutMarkFailed") };
      break;
    }
    updatedIds.push(...(data ?? []).map((r) => r.id as string));
  }
  const updated = new Set(updatedIds);
  const undone = paidRows.filter((r) => updated.has(r.id as string));

  const { error: auditError } = await admin.from("admin_booking_actions").insert(
    undone.map((r) => ({
      booking_id: r.id as string,
      admin_id: adminId,
      action: "payout_unpaid",
      from_value: r.paid_out_at as string,
      to_value: null,
      reason: null,
    }))
  );
  if (auditError) console.error("[setSessionsPaid] audit insert failed:", auditError);

  // An offset goes back only when nothing paid in its payment is still paid.
  const batches = new Map<string, { practitionerId: string; paidOutAt: string }>();
  for (const r of undone) {
    const key = `${r.practitioner_id}|${r.paid_out_at}`;
    batches.set(key, { practitionerId: r.practitioner_id as string, paidOutAt: r.paid_out_at as string });
  }
  for (const batch of batches.values()) await revertOffsets(admin, batch);

  return { success: true, paidOutAt: null, updated: undone.length, skipped: requested - undone.length, deducted: 0 };
}

/**
 * Hold one session's payout — Therapist Agreement §7.4. Heali may withhold
 * only the amount in dispute while it looks into a complaint, a suspected false
 * report or fraud; the reason is required, is shown to the therapist, and goes
 * to the audit table. A session already paid out can't be held.
 */
export async function setPayoutHold(
  bookingId: string,
  reason: string
): Promise<ActionResult & { heldAt?: string }> {
  const t = await getTranslations("actionErrors");
  const tp = await getTranslations("adminPlus");
  const actingAdmin = await requireAdmin();
  const trimmed = reason.trim();
  if (trimmed.length < 3) return { success: false, error: tp("errors.holdReasonRequired") };

  const admin = createAdminClient();
  const { data: booking } = await admin
    .from("bookings")
    .select("id, practitioner_id, scheduled_date, paid_out_at, payout_held_at")
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking) return { success: false, error: t("bookingNotFound") };
  if (booking.paid_out_at) return { success: false, error: tp("errors.holdAlreadyPaid") };
  if (booking.payout_held_at) return { success: true, heldAt: booking.payout_held_at as string };

  const at = new Date().toISOString();
  const { data: held, error } = await admin
    .from("bookings")
    .update({ payout_hold_reason: trimmed, payout_held_at: at, payout_held_by: actingAdmin.id })
    .eq("id", bookingId)
    .is("payout_held_at", null)
    .is("paid_out_at", null)
    .select("id");
  if (error || !held || held.length === 0) {
    if (error) console.error("[setPayoutHold] update failed:", error);
    return { success: false, error: tp("errors.holdFailed") };
  }

  const { error: auditError } = await admin.from("admin_booking_actions").insert({
    booking_id: bookingId,
    admin_id: actingAdmin.id,
    action: "payout_hold",
    from_value: null,
    to_value: at,
    reason: trimmed,
  });
  if (auditError) console.error("[setPayoutHold] audit insert failed:", auditError);

  await notifyTherapist(admin, booking.practitioner_id as string, "payout_hold_added", {
    bookingId,
    scheduledDate: booking.scheduled_date as string,
    reason: trimmed,
  });
  return { success: true, heldAt: at };
}

/** Release a hold: the session is payable again from the next payment run. */
export async function releasePayoutHold(bookingId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const tp = await getTranslations("adminPlus");
  const actingAdmin = await requireAdmin();
  const admin = createAdminClient();

  const { data: booking } = await admin
    .from("bookings")
    .select("id, practitioner_id, scheduled_date, payout_hold_reason, payout_held_at")
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking) return { success: false, error: t("bookingNotFound") };
  if (!booking.payout_held_at) return { success: true };

  const { data: released, error } = await admin
    .from("bookings")
    .update({ payout_hold_reason: null, payout_held_at: null, payout_held_by: null })
    .eq("id", bookingId)
    .not("payout_held_at", "is", null)
    .select("id");
  if (error || !released || released.length === 0) {
    if (error) console.error("[releasePayoutHold] update failed:", error);
    return { success: false, error: tp("errors.releaseFailed") };
  }

  const { error: auditError } = await admin.from("admin_booking_actions").insert({
    booking_id: bookingId,
    admin_id: actingAdmin.id,
    action: "payout_release",
    // The reason it was held, so the history reads "held because X, released".
    from_value: (booking.payout_hold_reason as string) ?? null,
    to_value: null,
    reason: null,
  });
  if (auditError) console.error("[releasePayoutHold] audit insert failed:", auditError);

  await notifyTherapist(admin, booking.practitioner_id as string, "payout_hold_released", {
    bookingId,
    scheduledDate: booking.scheduled_date as string,
  });
  return { success: true };
}

/** An offset may not be more than this — a typo guard, not a business rule. */
const MAX_OFFSET = 100_000;

/**
 * Add an offset — Therapist Agreement §7.5: a fixed, proven amount the
 * therapist owes Heali, deducted from their next payout. The therapist is told
 * in-app, with the reason, as the agreement requires notice first.
 */
export async function addPayoutOffset(
  practitionerId: string,
  amount: number,
  reason: string
): Promise<ActionResult & { offset?: PayoutOffset }> {
  const t = await getTranslations("actionErrors");
  const tp = await getTranslations("adminPlus");
  const actingAdmin = await requireAdmin();
  const value = round2(Number(amount));
  const trimmed = reason.trim();
  if (!Number.isFinite(value) || value <= 0 || value > MAX_OFFSET) {
    return { success: false, error: tp("errors.offsetAmountInvalid") };
  }
  if (trimmed.length < 3) return { success: false, error: tp("errors.offsetReasonRequired") };

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("id")
    .eq("id", practitionerId)
    .maybeSingle();
  if (!profile) return { success: false, error: t("practitionerNotFound") };

  const { data: row, error } = await admin
    .from("payout_adjustments")
    .insert({ practitioner_id: practitionerId, amount: value, reason: trimmed, created_by: actingAdmin.id })
    .select("id, practitioner_id, amount, reason, created_at, applied_at, released_at, release_reason")
    .single();
  if (error || !row) {
    if (error) console.error("[addPayoutOffset] insert failed:", error);
    return { success: false, error: tp("errors.offsetSaveFailed") };
  }

  await notifyTherapist(admin, practitionerId, "payout_offset_added", {
    offsetId: row.id as string,
    amount: value,
    reason: trimmed,
  });
  return { success: true, offset: toOffset(row as Record<string, unknown>) };
}

/** Withdraw an offset that hasn't been deducted yet. The therapist is told. */
export async function releasePayoutOffset(offsetId: string, reason: string): Promise<ActionResult> {
  const tp = await getTranslations("adminPlus");
  const actingAdmin = await requireAdmin();
  const admin = createAdminClient();
  const at = new Date().toISOString();

  const { data: released, error } = await admin
    .from("payout_adjustments")
    .update({
      released_at: at,
      released_by: actingAdmin.id,
      release_reason: reason.trim() || null,
      updated_at: at,
    })
    .eq("id", offsetId)
    .is("applied_at", null)
    .is("released_at", null)
    .select("practitioner_id, amount");
  if (error) {
    console.error("[releasePayoutOffset] update failed:", error);
    return { success: false, error: tp("errors.releaseFailed") };
  }
  if (!released || released.length === 0) return { success: false, error: tp("errors.offsetNotOpen") };

  await notifyTherapist(admin, released[0].practitioner_id as string, "payout_offset_released", {
    offsetId,
    amount: Number(released[0].amount) || 0,
  });
  return { success: true };
}

/** One therapist's offsets, every state — the admin therapist page. */
export async function fetchPractitionerOffsets(practitionerId: string): Promise<PayoutOffset[]> {
  await requireAdmin();
  return fetchOffsetsFor(practitionerId);
}

/**
 * The payables list as an Excel workbook, one row per session, laid out
 * right-to-left for a Hebrew reader, with a second sheet for offsets. Returned
 * base64-encoded for the browser to save.
 */
export async function exportPayoutsXlsx(params: {
  month: string;
  includePaid: boolean;
}): Promise<{ filename: string; base64: string }> {
  await requireAdmin();
  const tx = await getTranslations("adminPanel.payouts");
  const tp = await getTranslations("adminPlus");
  const locale = (await getLocale()) as Locale;
  const view = await loadPayouts(params.month, params.includePaid);

  const vatLabel: Record<VatStatus, string> = {
    exempt: tx("vatExempt"),
    registered: tx("vatRegistered"),
    unknown: tx("vatUnknown"),
  };

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Heali";
  const rtl = locale !== "en";
  const sheet = workbook.addWorksheet(tx("sheetName"), { views: [{ rightToLeft: rtl }] });
  sheet.columns = [
    { header: tx("xTreatmentMonth"), key: "month", width: 14 },
    { header: tx("xTherapist"), key: "therapist", width: 22 },
    { header: tx("xVatStatus"), key: "vatStatus", width: 14 },
    { header: tx("xPatient"), key: "patient", width: 22 },
    { header: tx("xDate"), key: "date", width: 13 },
    { header: tx("xTreatment"), key: "treatment", width: 20 },
    { header: tx("xPaidWith"), key: "paidWith", width: 12 },
    { header: tp("payouts.xBasis"), key: "basis", width: 16 },
    { header: tx("xPrice"), key: "price", width: 11 },
    { header: tx("xCommission"), key: "commission", width: 16 },
    { header: tx("xVat"), key: "vat", width: 11 },
    { header: tx("xPayout"), key: "payout", width: 13 },
    { header: tx("xDue"), key: "due", width: 13 },
    { header: tp("payouts.xPayoutStatus"), key: "payoutStatus", width: 14 },
    { header: tp("payouts.xHoldReason"), key: "holdReason", width: 28 },
    { header: tx("xPaidOut"), key: "paidOut", width: 13 },
    { header: tx("xBank"), key: "bank", width: 12 },
    { header: tx("xBranch"), key: "branch", width: 10 },
    { header: tx("xAccount"), key: "account", width: 16 },
  ];
  sheet.getRow(1).font = { bold: true };

  for (const month of view.months) {
    for (const therapist of month.therapists) {
      for (const s of therapist.sessions) {
        sheet.addRow({
          month: month.month,
          therapist: therapist.practitionerName,
          vatStatus: vatLabel[therapist.vatStatus],
          patient: s.patientName,
          date: s.scheduledDate,
          treatment: s.domainName,
          paidWith: s.paidWithPackage ? tx("xPackage") : tx("xCard"),
          basis: tp(`basis.${s.basis}`),
          price: s.price,
          commission: s.commission,
          vat: s.vat,
          payout: s.payout,
          due: s.dueDate,
          payoutStatus: s.paidOutAt
            ? tp("payoutState.paid")
            : s.heldAt
              ? tp("payoutState.held")
              : tp("payoutState.owed"),
          holdReason: s.holdReason ?? "",
          paidOut: s.paidOutAt ? s.paidOutAt.slice(0, 10) : "",
          bank: therapist.bankName || therapist.bankNumber,
          branch: therapist.bankBranchNumber,
          account: therapist.bankAccountNumber,
        });
      }
    }
  }
  for (const key of ["price", "commission", "vat", "payout"]) {
    sheet.getColumn(key).numFmt = "#,##0.00";
  }

  // Offsets — deducted per therapist, not per session, so a sheet of their own.
  const offsetSheet = workbook.addWorksheet(tp("payouts.offsetsSheetName"), { views: [{ rightToLeft: rtl }] });
  offsetSheet.columns = [
    { header: tx("xTherapist"), key: "therapist", width: 22 },
    { header: tp("payouts.xOffsetAmount"), key: "amount", width: 13 },
    { header: tp("payouts.xOffsetReason"), key: "reason", width: 34 },
    { header: tp("payouts.xOffsetAdded"), key: "added", width: 13 },
    { header: tp("payouts.xOffsetStatus"), key: "status", width: 16 },
    { header: tp("payouts.xOffsetClosed"), key: "closed", width: 13 },
  ];
  offsetSheet.getRow(1).font = { bold: true };
  for (const o of view.offsets) {
    offsetSheet.addRow({
      therapist: o.practitionerName,
      // Negative: it comes off what the therapist is paid.
      amount: -o.amount,
      reason: o.releaseReason ? `${o.reason} — ${o.releaseReason}` : o.reason,
      added: o.createdAt.slice(0, 10),
      status: o.releasedAt
        ? tp("offsetState.released")
        : o.appliedAt
          ? tp("offsetState.applied")
          : tp("offsetState.open"),
      closed: (o.appliedAt ?? o.releasedAt ?? "").slice(0, 10),
    });
  }
  offsetSheet.getColumn("amount").numFmt = "#,##0.00";

  const buffer = await workbook.xlsx.writeBuffer();
  return {
    filename: `heali-payouts-${params.month || "all"}.xlsx`,
    base64: Buffer.from(buffer as ArrayBuffer).toString("base64"),
  };
}
