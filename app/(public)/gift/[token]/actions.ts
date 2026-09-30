"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { localisedName, localisedSnapshotName } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { getLocale, getTranslations } from "next-intl/server";

export interface PackageGiftPreview {
  recipientName: string;
  buyerName: string;
  packageName: string;
  sessions: number;
  personalMessage: string | null;
  domainNames: string[];
  isOpen: boolean;
  alreadyClaimed: boolean;
}

export interface ClaimResult {
  success: boolean;
  error?: string;
}

/**
 * Look up a package gift — patient notes P63 and P64.
 *
 * Readable signed-out so the landing page can show what's waiting before asking
 * the recipient to authenticate.
 */
export async function fetchGiftPreview(token: string): Promise<PackageGiftPreview | null> {
  const admin = createAdminClient();
  // `*` so `canceled_at` is read once the 2026-10 migration has run, without
  // naming a column that might not exist yet.
  const { data } = await admin
    .from("package_gifts")
    .select("*")
    .eq("claim_token", token)
    .maybeSingle();

  if (!data) return null;
  // A scheduled gift isn't claimable until its send date arrives.
  if (!data.sent_at) return null;
  // Terms §8.6 — the buyer cancelled it before it was claimed, and was refunded.
  if (data.canceled_at && !data.claimed_at) return null;

  // The recipient is reading this page, so the treatment types it lists follow
  // their UI language.
  const locale = (await getLocale()) as Locale;
  const domainIds = (data.domain_ids as string[]) ?? [];
  const [{ data: buyer }, { data: domains }, { data: catalogue }] = await Promise.all([
    // A guest gift has no buyer account; its name is on the gift row.
    data.buyer_id
      ? admin.from("users").select("full_name").eq("id", data.buyer_id).maybeSingle()
      : Promise.resolve({ data: { full_name: data.buyer_name as string | null } }),
    domainIds.length > 0
      ? admin.from("treatment_domains").select("name, name_en").in("id", domainIds)
      : Promise.resolve({ data: [] as { name: string; name_en: string | null }[] }),
    // Supplies the English name when the package has not been renamed since the
    // gift was bought — see localisedSnapshotName.
    data.package_id
      ? admin.from("treatment_packages").select("name, name_en").eq("id", data.package_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return {
    recipientName: data.recipient_name as string,
    buyerName: (buyer?.full_name as string) ?? "",
    packageName: localisedSnapshotName(data.package_name as string, catalogue, locale),
    sessions: Number(data.sessions) || 0,
    personalMessage: (data.personal_message as string) ?? null,
    domainNames: (domains ?? []).map((d) => localisedName(d, locale)),
    isOpen: domainIds.length === 0,
    alreadyClaimed: Boolean(data.claimed_at),
  };
}

/**
 * Claim the gift into the signed-in patient's package wallet — P63/P64.
 *
 * The token is claimed first, conditioned on it still being unclaimed, so two
 * concurrent clicks can't mint two packages from one gift. If creating the
 * package then fails the claim is released, so the gift isn't lost.
 */
export async function claimPackageGift(token: string): Promise<ClaimResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("signInToClaim") };

  const admin = createAdminClient();
  const { data: gift } = await admin
    .from("package_gifts")
    .select("*")
    .eq("claim_token", token)
    .maybeSingle();

  if (!gift) return { success: false, error: t("invalidLink") };
  // Cancelled and refunded to the buyer (Terms §8.6) — nothing left to claim.
  if (gift.canceled_at) return { success: false, error: t("invalidLink") };
  if (!gift.sent_at) return { success: false, error: t("giftNotSentYet") };
  if (gift.claimed_at) return { success: false, error: t("giftAlreadyClaimed") };

  const { data: claimed } = await admin
    .from("package_gifts")
    .update({ claimed_at: new Date().toISOString(), claimed_by: user.id })
    .eq("id", gift.id)
    .is("claimed_at", null)
    .select("id");

  if (!claimed || claimed.length === 0) {
    return { success: false, error: t("giftAlreadyClaimed") };
  }

  const sessions = Number(gift.sessions) || 0;
  const { data: created, error } = await admin
    .from("patient_packages")
    .insert({
      patient_id: user.id,
      package_id: gift.package_id,
      package_name: gift.package_name,
      domain_ids: (gift.domain_ids as string[]) ?? [],
      // The package's specialty limit travels with the gift, when it has one.
      ...(Array.isArray(gift.specialty_ids) ? { specialty_ids: gift.specialty_ids as string[] } : {}),
      total_sessions: sessions,
      remaining_sessions: sessions,
      price_per_session: Number(gift.price_per_session),
      source: "gift",
    })
    .select("id")
    .single();

  if (error || !created) {
    console.error("[claimPackageGift] package insert failed:", error);
    await admin
      .from("package_gifts")
      .update({ claimed_at: null, claimed_by: null })
      .eq("id", gift.id);
    return { success: false, error: t("packageLoadFailed") };
  }

  await admin
    .from("package_gifts")
    .update({ patient_package_id: created.id })
    .eq("id", gift.id);

  return { success: true };
}
