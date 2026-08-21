"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface WalletCredit {
  id: string;
  amount: number;
  status: "active" | "used" | "refunded";
  createdAt: string;
  sourceLabel: string;
  /** #56 — did this move value into the wallet or out of it? */
  direction: "in" | "out";
  /** true when there's a refund_request with status="pending" pointing at this credit */
  hasPendingRefundRequest: boolean;
}

/**
 * One row of the treatments ledger — #56.
 *
 * Counted in sessions, not shekels, so it is deliberately a separate shape from
 * WalletCredit: the two balances never merge (#55).
 */
export interface WalletPackageEntry {
  id: string;
  packageName: string;
  /** Sessions added (+) or taken (−) by this row. */
  sessions: number;
  direction: "in" | "out";
  actionLabel: string;
  createdAt: string;
}

export interface WalletPackage {
  id: string;
  packageName: string;
  remainingSessions: number;
  totalSessions: number;
  /** Empty = "Heali All", bookable against anything (#60.1). */
  domainIds: string[];
}

export interface WalletData {
  /**
   * #55 — the spendable money balance (₪), from cancellation refunds and
   * credits granted by the team. Usable with any therapist.
   */
  activeBalance: number;
  /**
   * #55 also calls for a second balance measured in *treatments* from purchased
   * packages. That ledger has no storage yet — there is no patient-owned
   * package table (only `treatment_packages`, which is the admin catalogue), so
   * it is deliberately absent rather than faked. See notes #60.1 / #64.1.
   */
  credits: WalletCredit[];
  /**
   * #55 — the second balance, counted in treatments rather than shekels. Sum of
   * the sessions left across every package the patient holds.
   */
  treatmentsBalance: number;
  /** The packages themselves, so the wallet can show what each one covers. */
  packages: WalletPackage[];
  /** #56 — the treatments ledger: purchases in, bookings out, cancellations back. */
  packageLedger: WalletPackageEntry[];
}

export async function fetchWalletData(): Promise<WalletData> {
  const tLabels = await getTranslations("actionLabels");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { activeBalance: 0, credits: [], treatmentsBalance: 0, packages: [], packageLedger: [] };
  }

  const { data: credits } = await supabase
    .from("credits")
    .select("id, amount, status, source_booking_id, created_at")
    .eq("patient_id", user.id)
    .order("created_at", { ascending: false });

  // refund_requests table may not exist yet on environments where the
  // migration (db/migrations/2026-06-refund-requests.sql) hasn't been
  // applied. Tolerate that — credits still render; pending badges just
  // won't appear until the migration lands.
  let pendingCreditIds = new Set<string>();
  try {
    const { data: pendingRefunds } = await supabase
      .from("refund_requests")
      .select("source_credit_id")
      .eq("patient_id", user.id)
      .eq("status", "pending");
    pendingCreditIds = new Set(
      (pendingRefunds ?? [])
        .map((r: { source_credit_id: string | null }) => r.source_credit_id)
        .filter(Boolean) as string[]
    );
  } catch {
    // Table doesn't exist yet — treat as no pending refunds.
  }

  let activeBalance = 0;
  const mapped: WalletCredit[] = (credits ?? []).map((c: Record<string, unknown>) => {
    const amount = Number(c.amount);
    const status = c.status as WalletCredit["status"];
    if (status === "active") activeBalance += amount;
    return {
      id: c.id as string,
      amount,
      status,
      createdAt: c.created_at as string,
      // source_booking_id present ⇒ refund from a cancelled booking.
      // null ⇒ admin manually granted credit (no source booking).
      // #56 — the action type shown in the history row.
      sourceLabel:
        status === "used"
          ? tLabels("creditUsedForTreatment")
          : c.source_booking_id
            ? tLabels("creditRefundForCanceledTreatment")
            : tLabels("creditGrantedByTeam"),
      direction: status === "used" ? "out" : "in",
      hasPendingRefundRequest: pendingCreditIds.has(c.id as string),
    };
  });

  // ── The treatments half of the wallet — #55/#56 ────────────────────────
  //
  // patient_packages and bookings are service-role only, so this reads through
  // the admin client, scoped to the signed-in patient by the filters below.
  const admin = createAdminClient();
  const [{ data: ownedPackages }, { data: packageBookings }] = await Promise.all([
    admin
      .from("patient_packages")
      .select("id, package_name, domain_ids, total_sessions, remaining_sessions, created_at")
      .eq("patient_id", user.id)
      .order("created_at", { ascending: false }),
    // Only sessions actually drawn from a package appear in this ledger; a
    // booking paid by card belongs to the money side.
    admin
      .from("bookings")
      .select("id, status, scheduled_date, created_at, updated_at, patient_package_id")
      .eq("patient_id", user.id)
      .not("patient_package_id", "is", null)
      .order("created_at", { ascending: false }),
  ]);

  const packages: WalletPackage[] = (ownedPackages ?? []).map((p: Record<string, unknown>) => ({
    id: p.id as string,
    packageName: (p.package_name as string) ?? "",
    remainingSessions: Number(p.remaining_sessions) || 0,
    totalSessions: Number(p.total_sessions) || 0,
    domainIds: (p.domain_ids as string[]) ?? [],
  }));

  const treatmentsBalance = packages.reduce((sum, p) => sum + p.remainingSessions, 0);

  const nameByPackageId = new Map(packages.map((p) => [p.id, p.packageName]));
  const packageLedger: WalletPackageEntry[] = [];

  // Buying the package put sessions in.
  for (const p of ownedPackages ?? []) {
    packageLedger.push({
      id: `pkg-${p.id as string}`,
      packageName: (p.package_name as string) ?? "",
      sessions: Number(p.total_sessions) || 0,
      direction: "in",
      actionLabel: tLabels("packagePurchased"),
      createdAt: p.created_at as string,
    });
  }

  // Each booking took one out; cancelling put it back (#51), so a cancelled
  // booking nets to zero across its two rows rather than vanishing from the
  // history — the patient can see both halves of what happened.
  for (const b of packageBookings ?? []) {
    const pkgId = b.patient_package_id as string;
    const name = nameByPackageId.get(pkgId) ?? "";
    packageLedger.push({
      id: `book-${b.id as string}`,
      packageName: name,
      sessions: 1,
      direction: "out",
      actionLabel: tLabels("packageSessionBooked"),
      createdAt: (b.created_at as string) ?? (b.scheduled_date as string),
    });
    if (b.status === "canceled") {
      packageLedger.push({
        id: `cancel-${b.id as string}`,
        packageName: name,
        sessions: 1,
        direction: "in",
        actionLabel: tLabels("packageSessionReturned"),
        createdAt: (b.updated_at as string) ?? (b.created_at as string),
      });
    }
  }

  packageLedger.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  return {
    activeBalance: Number(activeBalance.toFixed(2)),
    credits: mapped,
    treatmentsBalance,
    packages,
    packageLedger,
  };
}

// Patient requests a cash refund for one specific active credit. The credit
// stays active until admin approves the request (at which point its status
// flips to "refunded" and an external wire transfer is initiated by admin).
export async function requestRefund(
  creditId: string,
  reason: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  // Validate credit belongs to caller and is currently active.
  const { data: credit } = await supabase
    .from("credits")
    .select("id, patient_id, amount, status")
    .eq("id", creditId)
    .single();
  if (!credit) return { success: false, error: t("creditNotFound") };
  if (credit.patient_id !== user.id) return { success: false, error: t("noPermission") };
  if (credit.status !== "active") {
    return { success: false, error: t("refundOnlyAvailableCredits") };
  }

  // Reject duplicate pending requests for the same credit (unique partial
  // index also enforces this at the DB level — this just gives a friendly error).
  const { data: existing } = await supabase
    .from("refund_requests")
    .select("id")
    .eq("source_credit_id", creditId)
    .eq("status", "pending")
    .limit(1);
  if (existing && existing.length > 0) {
    return { success: false, error: t("refundRequestPending") };
  }

  const { error } = await supabase.from("refund_requests").insert({
    patient_id: user.id,
    source_credit_id: creditId,
    amount: credit.amount,
    reason: reason.trim() || null,
    status: "pending",
  });

  if (error) {
    console.error("[requestRefund] insert failed:", error);
    return { success: false, error: t("refundRequestFailed") };
  }
  return { success: true };
}
