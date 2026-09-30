"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getTranslations } from "next-intl/server";
import { isCardcomEnabled, refundTransaction } from "@/lib/payments/cardcom";
import { computeRefund, resolveCancellation } from "@/lib/packages/cancellation";
import { notifyCancellationApproved, notifyCancellationRejected } from "@/lib/packages/notify";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface RefundRequest {
  id: string;
  patientId: string;
  patientName: string;
  patientEmail: string;
  sourceCreditId: string | null;
  amount: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  adminNotes: string;
  createdAt: string;
  resolvedAt: string | null;
}

export async function fetchRefundRequests(
  statusFilter: RefundRequest["status"] = "pending"
): Promise<RefundRequest[]> {
  const tLabels = await getTranslations("actionLabels");
  await requireAdmin();
  const supabase = await createClient();

  // Tolerate the case where the migration hasn't been applied yet —
  // admin sees an empty list instead of a 500.
  let requests: Array<Record<string, unknown>> | null = null;
  try {
    const { data } = await supabase
      .from("refund_requests")
      .select("id, patient_id, source_credit_id, amount, reason, status, admin_notes, created_at, resolved_at")
      .eq("status", statusFilter)
      .order("created_at", { ascending: false })
      .limit(100);
    requests = data;
  } catch {
    return [];
  }

  if (!requests || requests.length === 0) return [];

  const patientIds = [
    ...new Set(requests.map((r) => r.patient_id as string)),
  ];
  const { data: users } = await supabase
    .from("users")
    .select("id, full_name, email")
    .in("id", patientIds);

  const userMap: Record<string, { fullName: string; email: string }> = {};
  (users ?? []).forEach((u: { id: string; full_name: string; email: string }) => {
    userMap[u.id] = { fullName: u.full_name, email: u.email };
  });

  return requests.map((r: Record<string, unknown>) => {
    const patient = userMap[r.patient_id as string];
    return {
      id: r.id as string,
      patientId: r.patient_id as string,
      patientName: patient?.fullName ?? tLabels("patientFallback"),
      patientEmail: patient?.email ?? "",
      sourceCreditId: (r.source_credit_id as string | null) ?? null,
      amount: Number(r.amount),
      reason: (r.reason as string) ?? "",
      status: r.status as RefundRequest["status"],
      adminNotes: (r.admin_notes as string) ?? "",
      createdAt: r.created_at as string,
      resolvedAt: (r.resolved_at as string | null) ?? null,
    };
  });
}

// Approve a refund: mark the request approved + flip the linked credit to
// "refunded". The actual money transfer happens out-of-band (bank wire).
export async function approveRefundRequest(
  requestId: string,
  adminNotes?: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const { data: req } = await supabase
    .from("refund_requests")
    .select("id, source_credit_id, status")
    .eq("id", requestId)
    .single();
  if (!req) return { success: false, error: t("requestNotFound") };
  if (req.status !== "pending") {
    return { success: false, error: t("onlyPendingCanBeApproved") };
  }

  const { error } = await supabase
    .from("refund_requests")
    .update({
      status: "approved",
      admin_notes: adminNotes ?? null,
      resolved_by_admin_id: user.id,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", requestId);
  if (error) return { success: false, error: t("refundApproveFailed") };

  // Flip the underlying credit to refunded so it no longer counts toward
  // the patient's active balance. Skip if the credit was somehow deleted.
  if (req.source_credit_id) {
    await supabase
      .from("credits")
      .update({ status: "refunded" })
      .eq("id", req.source_credit_id);
  }

  return { success: true };
}

export async function rejectRefundRequest(
  requestId: string,
  adminNotes?: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const { data: req } = await supabase
    .from("refund_requests")
    .select("id, status")
    .eq("id", requestId)
    .single();
  if (!req) return { success: false, error: t("requestNotFound") };
  if (req.status !== "pending") {
    return { success: false, error: t("onlyPendingCanBeRejected") };
  }

  const { error } = await supabase
    .from("refund_requests")
    .update({
      status: "rejected",
      admin_notes: adminNotes ?? null,
      resolved_by_admin_id: user.id,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", requestId);
  if (error) return { success: false, error: t("refundRejectFailed") };

  // Credit stays active — patient can still use it at checkout.
  return { success: true };
}

export async function fetchPendingRefundCount(): Promise<number> {
  await requireAdmin();
  const supabase = await createClient();
  const { count } = await supabase
    .from("refund_requests")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending");
  return count ?? 0;
}

// ── Package cancellations — Terms of Use §8.6, §9 (2026-10) ────────────────
//
// A package's buyer, or a gift's recipient, asks from the wallet within 14 days
// of the purchase. They live in their own table rather than refund_requests:
// a refund_request cashes out one wallet credit, while a package cancellation
// carries a computed breakdown, a payer who may not be the requester, and a
// payment-provider refund. Both queues are decided on this page.

export interface PackageCancellationRequest {
  id: string;
  packageName: string;
  requesterName: string;
  requesterEmail: string;
  payerName: string;
  payerEmail: string;
  /** The money goes back to someone other than the requester (a gift's buyer). */
  payerIsSomeoneElse: boolean;
  isGift: boolean;
  purchasedAt: string;
  amountPaid: number;
  usedSessions: number;
  usedValue: number;
  fee: number;
  refundAmount: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  /** "cardcom" — refunded to the card automatically; "manual" — the team refunds it. */
  refundMethod: string | null;
  refundedAt: string | null;
  /** There is a CardCom transaction to reverse — the refund can be automatic. */
  hasCardTransaction: boolean;
  adminNotes: string;
  createdAt: string;
  resolvedAt: string | null;
}

export async function fetchPackageCancellationRequests(
  statusFilter: PackageCancellationRequest["status"] = "pending"
): Promise<PackageCancellationRequest[]> {
  await requireAdmin();
  const tLabels = await getTranslations("actionLabels");
  const admin = createAdminClient();

  // Tolerates a database the 2026-10 migration hasn't reached: the table is
  // missing, the read errors, and the queue is empty.
  const { data: rows, error } = await admin
    .from("package_cancellation_requests")
    .select("*")
    .eq("status", statusFilter)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error || !rows || rows.length === 0) return [];

  const requesterIds = [...new Set(rows.map((r) => r.requested_by as string | null).filter(Boolean))] as string[];
  const packageIds = rows.map((r) => r.patient_package_id as string | null).filter(Boolean) as string[];
  const giftIds = rows.map((r) => r.package_gift_id as string | null).filter(Boolean) as string[];
  const [{ data: users }, { data: packages }, { data: gifts }] = await Promise.all([
    requesterIds.length
      ? admin.from("users").select("id, full_name, email").in("id", requesterIds)
      : { data: [] as { id: string; full_name: string; email: string }[] },
    packageIds.length
      ? admin.from("patient_packages").select("*").in("id", packageIds)
      : { data: [] as Record<string, unknown>[] },
    giftIds.length
      ? admin.from("package_gifts").select("*").in("id", giftIds)
      : { data: [] as Record<string, unknown>[] },
  ]);
  const userById = new Map((users ?? []).map((u) => [u.id as string, u]));
  const packageById = new Map((packages ?? []).map((p) => [p.id as string, p]));
  const giftById = new Map((gifts ?? []).map((g) => [g.id as string, g]));

  return rows.map((r) => {
    const requester = userById.get(r.requested_by as string);
    const pkg = packageById.get(r.patient_package_id as string);
    const gift = giftById.get(r.package_gift_id as string);
    const transaction = gift ? gift.payment_transaction_id : pkg?.payment_transaction_id;
    return {
      id: r.id as string,
      packageName: (r.package_name as string) ?? "",
      requesterName: (requester?.full_name as string) ?? tLabels("patientFallback"),
      requesterEmail: (requester?.email as string) ?? "",
      payerName: (r.payer_name as string) ?? "",
      payerEmail: (r.payer_email as string) ?? "",
      payerIsSomeoneElse: Boolean(r.payer_id) ? r.payer_id !== r.requested_by : Boolean(r.payer_email),
      isGift: Boolean(r.package_gift_id),
      purchasedAt: r.purchased_at as string,
      amountPaid: Number(r.amount_paid) || 0,
      usedSessions: Number(r.used_sessions) || 0,
      usedValue: Number(r.used_value) || 0,
      fee: Number(r.cancellation_fee) || 0,
      refundAmount: Number(r.refund_amount) || 0,
      reason: (r.reason as string) ?? "",
      status: r.status as PackageCancellationRequest["status"],
      refundMethod: (r.refund_method as string | null) ?? null,
      refundedAt: (r.refunded_at as string | null) ?? null,
      hasCardTransaction: Boolean(transaction),
      adminNotes: (r.admin_notes as string) ?? "",
      createdAt: r.created_at as string,
      resolvedAt: (r.resolved_at as string | null) ?? null,
    };
  });
}

/**
 * Approve a package cancellation — Terms §8.6 and §9.
 *
 * The refund is recomputed from the package as it stands now (a session may
 * have been used since the request). Then, in order:
 *   1. the request is claimed pending → approved, which makes the rest run once;
 *   2. the package drops to 0 and is marked cancelled (an unclaimed gift's link
 *      stops working instead);
 *   3. family members lose access;
 *   4. the money goes back to the ORIGINAL payer: a CardCom refund of the
 *      purchase when CardCom is on and the purchase has a transaction,
 *      otherwise the request is flagged for a manual refund, which the team
 *      marks done here once made;
 *   5. the requester, the payer and — for a gift the buyer cancelled — the
 *      recipient are told, by email and in the app.
 */
export async function approvePackageCancellation(
  requestId: string,
  adminNotes?: string
): Promise<ActionResult & { refundMethod?: "cardcom" | "manual" | null }> {
  const adminUser = await requireAdmin();
  const t = await getTranslations("packagesPlus");
  const tErrors = await getTranslations("actionErrors");
  const admin = createAdminClient();

  const { data: req } = await admin
    .from("package_cancellation_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();
  if (!req) return { success: false, error: tErrors("requestNotFound") };
  if (req.status !== "pending") return { success: false, error: tErrors("onlyPendingCanBeApproved") };

  const resolved = await resolveCancellation(
    req.package_gift_id
      ? { giftId: req.package_gift_id as string }
      : { patientPackageId: req.patient_package_id as string }
  );
  if (typeof resolved === "string") {
    return { success: false, error: t("adminCannotApprove") };
  }
  const outcome = await computeRefund(resolved);
  const now = new Date().toISOString();
  const pkg = resolved.patientPackage;
  const sessionsCanceled = pkg ? Number(pkg.remaining_sessions) || 0 : Number(resolved.gift?.sessions) || 0;

  // 1. Claim — only one approval gets past this.
  const { data: claimed } = await admin
    .from("package_cancellation_requests")
    .update({
      status: "approved",
      patient_package_id: (pkg?.id as string | undefined) ?? req.patient_package_id,
      amount_paid: resolved.amountPaid,
      used_sessions: outcome.usedSessions,
      used_value: outcome.usedValue,
      cancellation_fee: outcome.fee,
      refund_amount: outcome.refund,
      sessions_canceled: sessionsCanceled,
      admin_notes: adminNotes?.trim() || null,
      resolved_by_admin_id: adminUser.id,
      resolved_at: now,
    })
    .eq("id", requestId)
    .eq("status", "pending")
    .select("id");
  if (!claimed || claimed.length === 0) {
    return { success: false, error: tErrors("onlyPendingCanBeApproved") };
  }

  // 2. Close the package (or the unclaimed gift).
  let canceledPackageId = (pkg?.id as string | undefined) ?? null;
  if (resolved.gift) {
    // `send_on` is cleared too: the daily dispatcher mails gifts whose send
    // date has come and that aren't sent, and a cancelled gift must never go.
    const { data: giftClosed } = await admin
      .from("package_gifts")
      .update({ canceled_at: now, ...(resolved.gift.sent_at ? {} : { send_on: null }) })
      .eq("id", resolved.gift.id as string)
      .select("patient_package_id");
    // Claimed between the request and now — cancel what it turned into.
    const claimedPackageId = giftClosed?.[0]?.patient_package_id as string | null | undefined;
    if (!canceledPackageId && claimedPackageId) canceledPackageId = claimedPackageId;
  }
  if (canceledPackageId) {
    const { error: closeError } = await admin
      .from("patient_packages")
      .update({ remaining_sessions: 0, canceled_at: now })
      .eq("id", canceledPackageId);
    if (closeError) console.error("[approvePackageCancellation] package close failed:", closeError);

    // 3. Family members lose access with it.
    const { error: revokeError } = await admin
      .from("package_family_members")
      .update({ revoked_at: now })
      .eq("patient_package_id", canceledPackageId)
      .is("revoked_at", null);
    if (revokeError) console.error("[approvePackageCancellation] share revoke failed:", revokeError);
  }

  // 4. The money, back to the original payer.
  let refundMethod: "cardcom" | "manual" | null = null;
  if (outcome.refund > 0) {
    refundMethod = "manual";
    let refundTransactionId: string | null = null;
    if (isCardcomEnabled() && resolved.transactionId) {
      const refund = await refundTransaction({
        transactionId: resolved.transactionId,
        amount: outcome.refund,
      });
      if (refund.success) {
        refundMethod = "cardcom";
        refundTransactionId = refund.data.refundTransactionId;
      } else {
        // Left for the team to refund by hand rather than failing an approval
        // that has already closed the package.
        console.error("[approvePackageCancellation] CardCom refund failed:", refund.error, { requestId });
      }
    }
    await admin
      .from("package_cancellation_requests")
      .update({
        refund_method: refundMethod,
        refund_transaction_id: refundTransactionId,
        refunded_at: refundMethod === "cardcom" ? now : null,
      })
      .eq("id", requestId);
  }

  // 5. Tell everyone involved.
  const partyIds = [req.requested_by as string | null, resolved.holderId].filter(Boolean) as string[];
  const { data: parties } = partyIds.length
    ? await admin.from("users").select("id, full_name, email").in("id", partyIds)
    : { data: [] as { id: string; full_name: string; email: string }[] };
  const partyOf = (id: string | null) => {
    const u = (parties ?? []).find((p) => p.id === id);
    return { id, name: (u?.full_name as string | undefined) ?? null, email: (u?.email as string | undefined) ?? null };
  };
  await notifyCancellationApproved({
    requester: partyOf((req.requested_by as string | null) ?? null),
    payer: resolved.payer,
    holder: resolved.holderId ? partyOf(resolved.holderId) : null,
    packageName: resolved.packageName,
    catalogueId: resolved.catalogueId,
    refundAmount: outcome.refund,
    method: refundMethod === "cardcom" ? "card" : "manual",
  });

  return { success: true, refundMethod };
}

export async function rejectPackageCancellation(
  requestId: string,
  adminNotes?: string
): Promise<ActionResult> {
  const adminUser = await requireAdmin();
  const tErrors = await getTranslations("actionErrors");
  const admin = createAdminClient();

  const { data: rejected } = await admin
    .from("package_cancellation_requests")
    .update({
      status: "rejected",
      admin_notes: adminNotes?.trim() || null,
      resolved_by_admin_id: adminUser.id,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", requestId)
    .eq("status", "pending")
    .select("requested_by, package_name, patient_package_id, package_gift_id");
  const row = rejected?.[0];
  if (!row) return { success: false, error: tErrors("onlyPendingCanBeRejected") };

  // The package stays exactly as it was; only the requester is told.
  const [{ data: requester }, { data: pkg }] = await Promise.all([
    row.requested_by
      ? admin.from("users").select("id, full_name, email").eq("id", row.requested_by as string).maybeSingle()
      : Promise.resolve({ data: null }),
    row.patient_package_id
      ? admin.from("patient_packages").select("package_id").eq("id", row.patient_package_id as string).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  await notifyCancellationRejected({
    requester: {
      id: (row.requested_by as string | null) ?? null,
      name: (requester?.full_name as string | undefined) ?? null,
      email: (requester?.email as string | undefined) ?? null,
    },
    packageName: (row.package_name as string) ?? "",
    catalogueId: (pkg?.package_id as string | null | undefined) ?? null,
    notes: adminNotes ?? null,
  });
  return { success: true };
}

/** The team made the manual refund to the original payment method. */
export async function markPackageRefundDone(requestId: string): Promise<ActionResult> {
  await requireAdmin();
  const t = await getTranslations("packagesPlus");
  const { data } = await createAdminClient()
    .from("package_cancellation_requests")
    .update({ refunded_at: new Date().toISOString() })
    .eq("id", requestId)
    .eq("status", "approved")
    .eq("refund_method", "manual")
    .is("refunded_at", null)
    .select("id");
  if (!data || data.length === 0) return { success: false, error: t("adminRefundMarkFailed") };
  return { success: true };
}
