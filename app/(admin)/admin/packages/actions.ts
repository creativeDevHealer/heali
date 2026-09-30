"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getTranslations } from "next-intl/server";
import {
  fetchPackageCancellationFee,
  writePackageCancellationFee,
} from "@/lib/packages/settings";

/**
 * Package analytics — admin requirements, 2026-09 (section 5): which package is
 * bought most, which least, and how many in total.
 *
 * A sale is a package bought for oneself or as a gift. A claimed gift also
 * becomes a patient_packages row (source "gift"), so those are left out of the
 * purchase count — the gift itself was already counted.
 */

export interface PackageSales {
  packageId: string;
  purchases: number;
  gifts: number;
  /** Sessions sold across both. */
  sessions: number;
  revenue: number;
}

export async function fetchPackageSales(): Promise<PackageSales[]> {
  await requireAdmin();
  const admin = createAdminClient();
  const [{ data: owned }, { data: gifts }] = await Promise.all([
    admin.from("patient_packages").select("package_id, source, total_sessions, price_per_session"),
    admin.from("package_gifts").select("package_id, sessions, price_per_session"),
  ]);

  const byPackage = new Map<string, PackageSales>();
  const entry = (id: string) => {
    const existing = byPackage.get(id);
    if (existing) return existing;
    const fresh = { packageId: id, purchases: 0, gifts: 0, sessions: 0, revenue: 0 };
    byPackage.set(id, fresh);
    return fresh;
  };

  for (const p of owned ?? []) {
    if (!p.package_id || p.source !== "self") continue;
    const e = entry(p.package_id as string);
    e.purchases += 1;
    e.sessions += Number(p.total_sessions) || 0;
    e.revenue += (Number(p.total_sessions) || 0) * (Number(p.price_per_session) || 0);
  }
  for (const g of gifts ?? []) {
    if (!g.package_id) continue;
    const e = entry(g.package_id as string);
    e.gifts += 1;
    e.sessions += Number(g.sessions) || 0;
    e.revenue += (Number(g.sessions) || 0) * (Number(g.price_per_session) || 0);
  }

  return [...byPackage.values()];
}

/**
 * The package cancellation fee (Terms §9.5) — a platform setting edited on
 * /admin/finance beside the payout rules, and deducted from every package
 * refund. Lives with the package actions so the finance screen only mounts it.
 */
export async function fetchPackageCancellationFeeSetting(): Promise<number> {
  await requireAdmin();
  return fetchPackageCancellationFee();
}

export async function savePackageCancellationFee(
  fee: number
): Promise<{ success: boolean; error?: string }> {
  await requireAdmin();
  const t = await getTranslations("packagesPlus");
  if (!Number.isFinite(fee) || fee < 0) return { success: false, error: t("feeSettingError") };
  const ok = await writePackageCancellationFee(Number(fee.toFixed(2)));
  return ok ? { success: true } : { success: false, error: t("feeSettingSaveFailed") };
}
