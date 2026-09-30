import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { fetchPackageCancellationFee } from "@/lib/packages/settings";
import { refundDeadline, refundOutcome, withinRefundWindow, type RefundOutcome } from "@/lib/packages/rules";

/**
 * Package cancellation and refund — Terms of Use 16.09.2026 §8.6 and §9.
 *
 *   - The buyer, or a gift's recipient, may ask to cancel within 14 days of the
 *     purchase (§8.6, §9.1).
 *   - The refund is what was paid, less every session already used at its
 *     regular price and never under ₪350 (§9.3–9.4), less the cancellation fee
 *     (§9.5, the `package_cancellation_fee` setting).
 *   - It goes back to the ORIGINAL payer's payment method (§8.6) — for a gift,
 *     the buyer's, whoever asked.
 *
 * Shared by the wallet (preview and request) and the admin approval, which
 * recomputes: a session may have been used between the request and the
 * decision, and the money that goes back has to reflect it.
 */

export type CancellationTarget = { patientPackageId?: string; giftId?: string };

/** Why a package can't be cancelled online. Each has its own wallet message. */
export type CancellationBlock =
  | "notFound"
  | "notAllowed"
  | "canceled"
  | "converted"
  | "windowClosed"
  | "pending"
  | "nothingToRefund"
  | "support";

export interface ResolvedCancellation {
  /** Null for a gift nobody has claimed yet. */
  patientPackage: Record<string, unknown> | null;
  gift: Record<string, unknown> | null;
  /** The stored (Hebrew) snapshot name. */
  packageName: string;
  /** The catalogue row, for the English name. */
  catalogueId: string | null;
  purchasedAt: string;
  amountPaid: number;
  transactionId: string | null;
  payer: { id: string | null; name: string | null; email: string | null };
  holderId: string | null;
  remainingSessions: number;
}

/**
 * A booking drawn from a package used its session unless it was cancelled or
 * declined — both of which hand the session back (#51). A late cancellation
 * still consumed it (Terms §10.2), which `late_canceled_at` records.
 */
export function bookingUsedSession(b: Record<string, unknown>): boolean {
  if (b.late_canceled_at) return true;
  return b.status !== "canceled" && b.status !== "declined";
}

const money = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Who paid, how much, when and with which transaction — for a package bought
 * for oneself, a claimed gift, or a gift nobody has claimed yet.
 *
 * With `requesterId`, someone who is neither the holder nor the gift's buyer
 * learns nothing past "not allowed" — not even whether the package exists in
 * some other state.
 */
export async function resolveCancellation(
  target: CancellationTarget,
  requesterId?: string
): Promise<ResolvedCancellation | CancellationBlock> {
  const admin = createAdminClient();

  let pkg: Record<string, unknown> | null = null;
  let gift: Record<string, unknown> | null = null;

  if (target.patientPackageId) {
    const { data } = await admin
      .from("patient_packages")
      .select("*")
      .eq("id", target.patientPackageId)
      .maybeSingle();
    pkg = data;
    if (!pkg) return "notFound";
    if (pkg.source === "gift") {
      const { data: g } = await admin
        .from("package_gifts")
        .select("*")
        .eq("patient_package_id", pkg.id as string)
        .maybeSingle();
      gift = g;
    }
  } else if (target.giftId) {
    const { data } = await admin
      .from("package_gifts")
      .select("*")
      .eq("id", target.giftId)
      .maybeSingle();
    gift = data;
    if (!gift) return "notFound";
    if (gift.patient_package_id) {
      const { data: claimed } = await admin
        .from("patient_packages")
        .select("*")
        .eq("id", gift.patient_package_id as string)
        .maybeSingle();
      pkg = claimed;
    }
  } else {
    return "notFound";
  }

  if (
    requesterId &&
    pkg?.patient_id !== requesterId &&
    !(gift && gift.buyer_id === requesterId)
  ) {
    return "notAllowed";
  }

  if (pkg?.canceled_at || gift?.canceled_at) return "canceled";

  // A converted package, either end of it: its value now sits in another row
  // (and maybe in wallet credit), so the refund can't be read off one purchase.
  // The team handles these by hand.
  if (pkg) {
    if (pkg.source === "conversion") return "converted";
    const { data: conversion, error } = await admin
      .from("package_conversions")
      .select("id")
      .eq("from_package_id", pkg.id as string)
      .limit(1);
    if (!error && conversion && conversion.length > 0) return "converted";
  }

  const remainingSessions = pkg ? Number(pkg.remaining_sessions) || 0 : Number(gift?.sessions) || 0;

  if (gift) {
    let payer: ResolvedCancellation["payer"] = {
      id: null,
      name: (gift.buyer_name as string | null) ?? null,
      email: (gift.buyer_email as string | null) ?? null,
    };
    if (gift.buyer_id) {
      const { data: buyer } = await admin
        .from("users")
        .select("id, full_name, email")
        .eq("id", gift.buyer_id as string)
        .maybeSingle();
      payer = {
        id: gift.buyer_id as string,
        name: (buyer?.full_name as string | null) ?? null,
        email: (buyer?.email as string | null) ?? null,
      };
    }
    return {
      patientPackage: pkg,
      gift,
      packageName: (gift.package_name as string) ?? "",
      catalogueId: (gift.package_id as string | null) ?? null,
      purchasedAt: gift.created_at as string,
      amountPaid:
        gift.amount_paid != null
          ? money(gift.amount_paid)
          : money(gift.sessions) * money(gift.price_per_session),
      transactionId: (gift.payment_transaction_id as string | null) ?? null,
      payer,
      holderId: (pkg?.patient_id as string | null) ?? null,
      remainingSessions,
    };
  }

  // Bought for oneself. Anything else (an organisation's package) was paid by
  // someone this flow can't refund.
  if (!pkg || pkg.source !== "self") return "support";

  const { data: holder } = await admin
    .from("users")
    .select("id, full_name, email")
    .eq("id", pkg.patient_id as string)
    .maybeSingle();
  return {
    patientPackage: pkg,
    gift: null,
    packageName: (pkg.package_name as string) ?? "",
    catalogueId: (pkg.package_id as string | null) ?? null,
    purchasedAt: pkg.created_at as string,
    amountPaid:
      pkg.amount_paid != null
        ? money(pkg.amount_paid)
        : money(pkg.total_sessions) * money(pkg.price_per_session),
    transactionId: (pkg.payment_transaction_id as string | null) ?? null,
    payer: {
      id: pkg.patient_id as string,
      name: (holder?.full_name as string | null) ?? null,
      email: (holder?.email as string | null) ?? null,
    },
    holderId: pkg.patient_id as string,
    remainingSessions,
  };
}

/** Whether this account may ask for the cancellation: the holder, or the buyer of a gift. */
export function mayRequestCancellation(resolved: ResolvedCancellation, userId: string): boolean {
  if (resolved.holderId === userId) return true;
  return Boolean(resolved.gift && resolved.gift.buyer_id === userId);
}

/**
 * The refund for a resolved package as things stand now. Every booking drawn
 * from the package counts — the holder's own and their family members' — since
 * each one spent a session of what was paid for.
 */
export async function computeRefund(resolved: ResolvedCancellation): Promise<RefundOutcome> {
  const fee = await fetchPackageCancellationFee();
  if (!resolved.patientPackage) return refundOutcome(resolved.amountPaid, [], fee);

  // `*` so `late_canceled_at` is read once its migration has run, without
  // naming a column that might not exist yet.
  const { data: bookings } = await createAdminClient()
    .from("bookings")
    .select("*")
    .eq("patient_package_id", resolved.patientPackage.id as string);
  // Package bookings store the session's regular price in price_at_booking.
  const usedPrices = (bookings ?? [])
    .filter((b: Record<string, unknown>) => bookingUsedSession(b))
    .map((b: Record<string, unknown>) => money(b.price_at_booking));
  return refundOutcome(resolved.amountPaid, usedPrices, fee);
}

/** An open request already covers this package or gift. */
export async function hasPendingCancellation(resolved: ResolvedCancellation): Promise<boolean> {
  const admin = createAdminClient();
  const pendingFor = async (column: "patient_package_id" | "package_gift_id", id: string) => {
    const { data, error } = await admin
      .from("package_cancellation_requests")
      .select("id")
      .eq("status", "pending")
      .eq(column, id)
      .limit(1);
    return !error && (data?.length ?? 0) > 0;
  };
  const [byPackage, byGift] = await Promise.all([
    resolved.patientPackage
      ? pendingFor("patient_package_id", resolved.patientPackage.id as string)
      : false,
    resolved.gift ? pendingFor("package_gift_id", resolved.gift.id as string) : false,
  ]);
  return byPackage || byGift;
}

export interface CancellationCheck {
  resolved: ResolvedCancellation | null;
  outcome: RefundOutcome | null;
  deadline: string | null;
  block: CancellationBlock | null;
}

/**
 * Everything the wallet needs to show the preview, and the request needs to
 * refuse or record it: who paid what, the refund, and — when it can't be done
 * online — why.
 */
export async function checkCancellation(
  target: CancellationTarget,
  userId: string
): Promise<CancellationCheck> {
  const resolved = await resolveCancellation(target, userId);
  if (typeof resolved === "string") {
    return { resolved: null, outcome: null, deadline: null, block: resolved };
  }
  if (!mayRequestCancellation(resolved, userId)) {
    return { resolved: null, outcome: null, deadline: null, block: "notAllowed" };
  }

  const deadline = refundDeadline(resolved.purchasedAt);
  const outcome = await computeRefund(resolved);
  let block: CancellationBlock | null = null;
  if (!withinRefundWindow(resolved.purchasedAt)) block = "windowClosed";
  else if (await hasPendingCancellation(resolved)) block = "pending";
  else if (outcome.refund <= 0) block = "nothingToRefund";
  return { resolved, outcome, deadline, block };
}
