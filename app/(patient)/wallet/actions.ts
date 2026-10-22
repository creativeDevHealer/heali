"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import { localisedSnapshotName } from "@/lib/taxonomy/localised";
import { fetchSharedPackages } from "@/lib/packages/family";
import { isCreditExpired } from "@/lib/credits/expiry";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface WalletCredit {
  id: string;
  amount: number;
  status: "active" | "used" | "refunded" | "expired";
  createdAt: string;
  /**
   * Client notes 2026-10-20 — when a business benefit stops being usable.
   * Null for credit that never expires.
   */
  expiresAt: string | null;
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
   * the sessions left across every package the patient holds. A cancelled
   * package (Terms §9) counts for nothing, and a package a family member shared
   * stays theirs — it is listed in the wallet but not added here.
   */
  treatmentsBalance: number;
  /** The packages themselves, so the wallet can show what each one covers. */
  packages: WalletPackage[];
  /**
   * #56 — the treatments ledger: purchases in, bookings out, cancellations
   * back; since 2026-10 also conversions (out of one package, into another),
   * sessions family members used, and a cancelled package's balance.
   */
  packageLedger: WalletPackageEntry[];
}

export async function fetchWalletData(): Promise<WalletData> {
  const tLabels = await getTranslations("actionLabels");
  const tPlus = await getTranslations("packagesPlus");
  const locale = (await getLocale()) as Locale;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { activeBalance: 0, credits: [], treatmentsBalance: 0, packages: [], packageLedger: [] };
  }

  // `*` so `expires_at` is read once db/migrations/2026-10-credit-expiry.sql
  // has run, without failing before it.
  const { data: credits } = await supabase
    .from("credits")
    .select("*")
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
  const now = new Date();
  const mapped: WalletCredit[] = (credits ?? []).map((c: Record<string, unknown>) => {
    const amount = Number(c.amount);
    const expiresAt = (c.expires_at as string | null | undefined) ?? null;
    // Past its date but not yet closed by the daily job — already expired.
    const status: WalletCredit["status"] =
      c.status === "active" && isCreditExpired(expiresAt, now)
        ? "expired"
        : (c.status as WalletCredit["status"]);
    if (status === "active") activeBalance += amount;
    return {
      id: c.id as string,
      amount,
      status,
      expiresAt,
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
  const [
    { data: ownedPackages },
    { data: packageBookings },
    { data: conversions },
    { data: catalogue },
    shared,
  ] = await Promise.all([
    // `*` so `canceled_at` is read once the 2026-10 migration has run.
    admin
      .from("patient_packages")
      .select("*")
      .eq("patient_id", user.id)
      .order("created_at", { ascending: false }),
    // Only sessions actually drawn from a package appear in this ledger; a
    // booking paid by card belongs to the money side. `*` so a late
    // cancellation (`late_canceled_at`) is read once its migration has run.
    admin
      .from("bookings")
      .select("*")
      .eq("patient_id", user.id)
      .not("patient_package_id", "is", null)
      .order("created_at", { ascending: false }),
    // Client notes 2026-09-28 §3 — conversions, out of one package into another.
    admin.from("package_conversions").select("*").eq("patient_id", user.id),
    // English names for packages not renamed since purchase.
    admin.from("treatment_packages").select("id, name, name_en"),
    // Terms §8.5 — packages family members shared with this account; their
    // names label the sessions this patient booked from them.
    fetchSharedPackages(user),
  ]);

  const nameOf = (p: Record<string, unknown>) =>
    localisedSnapshotName(
      (p.package_name as string) ?? "",
      (catalogue ?? []).find((c) => c.id === p.package_id),
      locale
    );

  const packages: WalletPackage[] = (ownedPackages ?? []).map((p: Record<string, unknown>) => ({
    id: p.id as string,
    packageName: nameOf(p),
    remainingSessions: p.canceled_at ? 0 : Number(p.remaining_sessions) || 0,
    totalSessions: Number(p.total_sessions) || 0,
    domainIds: (p.domain_ids as string[]) ?? [],
  }));

  const treatmentsBalance = packages.reduce((sum, p) => sum + p.remainingSessions, 0);

  const nameByPackageId = new Map(packages.map((p) => [p.id, p.packageName]));
  for (const s of shared) nameByPackageId.set(s.pkg.id as string, nameOf(s.pkg));
  const ownIds = packages.map((p) => p.id);

  // Sessions the holder's family members booked from these packages (Terms
  // §8.5 — the holder sees who used which session), and the balance each
  // cancelled package gave up (Terms §9).
  const [{ data: memberBookings }, { data: approvedCancellations }] = await Promise.all([
    ownIds.length
      ? admin
          .from("bookings")
          .select("*")
          .in("patient_package_id", ownIds)
          .neq("patient_id", user.id)
      : { data: [] as Record<string, unknown>[] },
    ownIds.length
      ? admin
          .from("package_cancellation_requests")
          .select("id, patient_package_id, sessions_canceled, resolved_at")
          .eq("status", "approved")
          .in("patient_package_id", ownIds)
      : { data: [] as Record<string, unknown>[] },
  ]);
  const memberIds = [...new Set((memberBookings ?? []).map((b) => b.patient_id as string))];
  const { data: memberUsers } = memberIds.length
    ? await admin.from("users").select("id, full_name").in("id", memberIds)
    : { data: [] as { id: string; full_name: string }[] };
  const memberName = new Map((memberUsers ?? []).map((u) => [u.id as string, (u.full_name as string) ?? ""]));

  const packageLedger: WalletPackageEntry[] = [];

  // Buying the package put sessions in — or receiving it as a gift, or
  // converting another package into it.
  const convertedFrom = new Map(
    (conversions ?? []).map((c) => [c.to_package_id as string, c.from_package_id as string])
  );
  for (const p of ownedPackages ?? []) {
    const fromId = convertedFrom.get(p.id as string);
    packageLedger.push({
      id: `pkg-${p.id as string}`,
      packageName: nameOf(p),
      sessions: Number(p.total_sessions) || 0,
      direction: "in",
      actionLabel:
        p.source === "conversion"
          ? tPlus("ledgerConvertedIn", { from: (fromId && nameByPackageId.get(fromId)) || "—" })
          : p.source === "gift"
            ? tPlus("ledgerGiftReceived")
            : tLabels("packagePurchased"),
      createdAt: p.created_at as string,
    });
  }

  // Converting took what was left out of the old package.
  for (const c of conversions ?? []) {
    const fromId = c.from_package_id as string | null;
    if (!fromId) continue;
    packageLedger.push({
      id: `conv-${c.id as string}`,
      packageName: nameByPackageId.get(fromId) ?? "",
      sessions: Number(c.sessions_from) || 0,
      direction: "out",
      actionLabel: tPlus("ledgerConvertedOut", {
        to: nameByPackageId.get(c.to_package_id as string) || "—",
      }),
      createdAt: c.created_at as string,
    });
  }

  // A cancelled package gave up whatever it still held.
  for (const r of approvedCancellations ?? []) {
    const sessions = Number(r.sessions_canceled) || 0;
    if (sessions <= 0) continue;
    packageLedger.push({
      id: `pkgcancel-${r.id as string}`,
      packageName: nameByPackageId.get(r.patient_package_id as string) ?? "",
      sessions,
      direction: "out",
      actionLabel: tPlus("ledgerPackageCanceled"),
      createdAt: (r.resolved_at as string) ?? new Date().toISOString(),
    });
  }

  // Each booking took one out; cancelling put it back (#51), so a cancelled
  // booking nets to zero across its two rows rather than vanishing from the
  // history — the patient can see both halves of what happened. A late
  // cancellation (Terms §10.2) still used the session, so nothing comes back.
  const bookingRows = [
    ...(packageBookings ?? []).map((b) => ({ b, by: null as string | null })),
    ...(memberBookings ?? []).map((b) => ({
      b,
      by: memberName.get(b.patient_id as string) || tPlus("familyMemberFallback"),
    })),
  ];
  const ownIdSet = new Set(ownIds);
  for (const { b, by } of bookingRows) {
    const pkgId = b.patient_package_id as string;
    const name = nameByPackageId.get(pkgId) ?? "";
    packageLedger.push({
      id: `book-${b.id as string}`,
      packageName: name,
      sessions: 1,
      direction: "out",
      // A session this patient booked from a family member's package came
      // out of that package, not theirs — say so.
      actionLabel: by
        ? tPlus("ledgerBookedBy", { name: by })
        : ownIdSet.has(pkgId)
          ? tLabels("packageSessionBooked")
          : tPlus("ledgerBookedFromShared"),
      createdAt: (b.created_at as string) ?? (b.scheduled_date as string),
    });
    if (b.status === "canceled" && !b.late_canceled_at) {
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

  // The remainder of a conversion went to the wallet as credit; say so rather
  // than "granted by the team".
  const conversionCreditIds = new Set(
    (conversions ?? []).map((c) => c.credit_id as string | null).filter(Boolean) as string[]
  );
  for (const c of mapped) {
    if (c.status !== "used" && conversionCreditIds.has(c.id)) {
      c.sourceLabel = tPlus("ledgerConversionCredit");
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
    .select("*")
    .eq("id", creditId)
    .single();
  if (!credit) return { success: false, error: t("creditNotFound") };
  if (credit.patient_id !== user.id) return { success: false, error: t("noPermission") };
  // An expired business benefit has no value left to refund (2026-10-20).
  if (credit.status !== "active" || isCreditExpired(credit.expires_at as string | null | undefined)) {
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
