"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";

export interface ClaimPreview {
  fullName: string;
  packageLabel: string;
  amount: number;
  orgName: string;
  alreadyClaimed: boolean;
}

export interface ClaimResult {
  success: boolean;
  error?: string;
  amount?: number;
}

/**
 * Look up a gift claim link — B2B notes #71–#73.1.
 *
 * Readable without signing in so the landing page can say what's waiting
 * before asking the recipient to authenticate. Deliberately returns nothing
 * that identifies other recipients.
 */
export async function fetchClaimPreview(token: string): Promise<ClaimPreview | null> {
  const admin = createAdminClient();

  const { data } = await admin
    .from("org_gift_recipients")
    .select(`
      id, full_name, claimed_at,
      org_gift_sends!inner (
        package_label, amount_per_employee, sent_at,
        organizations!inner ( legal_name, trade_name )
      )
    `)
    .eq("claim_token", token)
    .maybeSingle();

  if (!data) return null;

  const send = data.org_gift_sends as unknown as {
    package_label: string;
    amount_per_employee: string;
    sent_at: string | null;
    organizations: { legal_name: string; trade_name: string | null };
  };

  // A scheduled send isn't claimable until its date arrives (#66).
  if (!send.sent_at) return null;

  return {
    fullName: data.full_name as string,
    packageLabel: send.package_label,
    amount: Number(send.amount_per_employee),
    orgName: send.organizations.trade_name || send.organizations.legal_name,
    alreadyClaimed: Boolean(data.claimed_at),
  };
}

/**
 * Claim the gift into the signed-in user's Heali wallet — #71, #73, #73.1.
 *
 * The token is single-use: `claimed_at` is set in the same update that stamps
 * the claimer, and the update is conditioned on it still being null, so two
 * concurrent clicks can't mint two credits from one gift.
 *
 * From here the employee is an ordinary Heali patient (#74) — the credit is a
 * normal wallet credit and books treatments the same way any other does.
 */
export async function claimGift(token: string): Promise<ClaimResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("signInToClaim") };

  const admin = createAdminClient();

  const { data: recipient } = await admin
    .from("org_gift_recipients")
    .select("id, claimed_at, gift_send_id, org_gift_sends!inner (amount_per_employee, sent_at)")
    .eq("claim_token", token)
    .maybeSingle();

  if (!recipient) return { success: false, error: t("invalidLink") };
  if (recipient.claimed_at) return { success: false, error: t("giftAlreadyClaimed") };

  const send = recipient.org_gift_sends as unknown as {
    amount_per_employee: string;
    sent_at: string | null;
  };
  if (!send.sent_at) return { success: false, error: t("giftNotSentYet") };

  const amount = Number(send.amount_per_employee);

  // Claim the token first, conditioned on it still being unclaimed. If another
  // request got there first this matches zero rows and we stop before creating
  // a credit.
  const { data: claimed } = await admin
    .from("org_gift_recipients")
    .update({ claimed_at: new Date().toISOString(), claimed_by: user.id })
    .eq("id", recipient.id)
    .is("claimed_at", null)
    .select("id");

  if (!claimed || claimed.length === 0) {
    return { success: false, error: t("giftAlreadyClaimed") };
  }

  const { data: credit, error: creditError } = await admin
    .from("credits")
    .insert({ patient_id: user.id, amount, status: "active" })
    .select("id")
    .single();

  if (creditError || !credit) {
    console.error("[claimGift] credit insert failed:", creditError);
    // Release the claim so the recipient can retry rather than losing the gift.
    await admin
      .from("org_gift_recipients")
      .update({ claimed_at: null, claimed_by: null })
      .eq("id", recipient.id);
    return { success: false, error: t("creditLoadFailed") };
  }

  await admin
    .from("org_gift_recipients")
    .update({ credit_id: credit.id })
    .eq("id", recipient.id);

  return { success: true, amount };
}
