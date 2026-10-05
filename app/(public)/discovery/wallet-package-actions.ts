"use server";

import { getLocale } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { packageLabels, redeemablePackageFor } from "@/lib/packages/redeem";
import type { Locale } from "@/i18n/request";

export interface WalletPackageSummary {
  name: string;
  coverage: string;
  remainingSessions: number;
}

/**
 * The package a "מימוש טיפול" link filters discovery by, for the banner that
 * says so (client notes 2026-10-04). Null for anything the signed-in account
 * can't book with.
 */
export async function fetchWalletPackageSummary(
  patientPackageId: string
): Promise<WalletPackageSummary | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const held = await redeemablePackageFor(user, patientPackageId);
  if (!held) return null;
  const labels = await packageLabels((await getLocale()) as Locale);
  return {
    name: labels.name(held),
    coverage: labels.coverage(held),
    remainingSessions: held.remainingSessions,
  };
}

export interface WalletPackageCoverage {
  /** Empty = no treatment-type limit (Heali All). */
  domainIds: string[];
  /** Empty = no specialty limit. */
  specialtyIds: string[];
}

/**
 * What a package being redeemed covers, for the booking page to start on a
 * treatment it can pay for (client notes 2026-10-04, part 3). Null when the
 * signed-in account can't book with it, or it has no sessions left — the
 * booking page then carries on as if no package had been passed.
 */
export async function fetchWalletPackageCoverage(
  patientPackageId: string
): Promise<WalletPackageCoverage | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const held = await redeemablePackageFor(user, patientPackageId);
  if (!held || held.remainingSessions <= 0) return null;
  return { domainIds: held.domainIds, specialtyIds: held.specialtyIds };
}
