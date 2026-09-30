import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The package cancellation fee — Terms of Use §9.5 ("the company may charge a
 * cancellation fee at the rate the law allows").
 *
 * A fixed amount in shekels, deducted from a package refund. It lives in
 * `platform_settings` beside the payout rules and is edited from /admin/finance.
 * 0 — no fee — until the admin sets one.
 */

const FEE_KEY = "package_cancellation_fee";
export const DEFAULT_PACKAGE_CANCELLATION_FEE = 0;

export async function fetchPackageCancellationFee(): Promise<number> {
  const { data } = await createAdminClient()
    .from("platform_settings")
    .select("value")
    .eq("key", FEE_KEY)
    .maybeSingle();
  const fee = Number(data?.value);
  return data && Number.isFinite(fee) && fee >= 0 ? fee : DEFAULT_PACKAGE_CANCELLATION_FEE;
}

/** Callers are responsible for checking admin rights. */
export async function writePackageCancellationFee(fee: number): Promise<boolean> {
  const { error } = await createAdminClient()
    .from("platform_settings")
    .upsert(
      { key: FEE_KEY, value: fee, updated_at: new Date().toISOString() },
      { onConflict: "key" }
    );
  return !error;
}
