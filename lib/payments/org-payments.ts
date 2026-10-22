import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { createLowProfile, getLowProfileResult } from "@/lib/payments/cardcom";
import { deliverGiftSend, emailGiftInvoice } from "@/lib/business/gift-delivery";
import { publicSiteUrl } from "@/lib/site-url";
import { syncOrgEventToCrm } from "@/lib/crm/gohighlevel";

/**
 * Organisation payments through CardCom (client notes, 2026-09-17: "connect
 * CardCom now, so the full purchase flow and invoice can be reviewed").
 *
 * Two hosted sessions:
 *   - a gift send is charged before anything is sent — the card is also kept,
 *     so the organisation's next recurring plan doesn't ask for it again;
 *   - a card is saved (no charge) for a recurring plan, which is then charged
 *     month by month by the billing job.
 *
 * Both come back through /api/cardcom/success and the webhook with a reference
 * that says which kind it was ("gift:<send id>" / "orgcard:<org id>"). Bookings
 * keep their plain booking id, so their handling is untouched.
 */

export const GIFT_REF = "gift:";
export const ORG_CARD_REF = "orgcard:";

export function isOrgPaymentRef(ref: string | null | undefined): ref is string {
  return Boolean(ref && (ref.startsWith(GIFT_REF) || ref.startsWith(ORG_CARD_REF)));
}

function callbackUrls(ref: string) {
  const base = publicSiteUrl();
  const encoded = encodeURIComponent(ref);
  return {
    successRedirectUrl: `${base}/api/cardcom/success?ref=${encoded}`,
    failedRedirectUrl: `${base}/api/cardcom/failure?ref=${encoded}`,
    webHookUrl: `${base}/api/cardcom/webhook`,
  };
}

/** Opens the payment page for a gift send that is recorded and waiting to be paid. */
export async function startGiftPayment(params: {
  sendId: string;
  total: number;
  description: string;
  orgName: string;
  contactEmail: string;
}): Promise<{ url: string } | { error: string }> {
  const ref = `${GIFT_REF}${params.sendId}`;
  const session = await createLowProfile({
    amount: params.total,
    returnValue: ref,
    productName: params.description,
    operation: "ChargeAndCreateToken",
    customer: { fullName: params.orgName, email: params.contactEmail },
    document: { name: params.orgName, email: params.contactEmail, description: params.description },
    ...callbackUrls(ref),
  });
  if (!session.success) {
    console.error("[startGiftPayment] CardCom session failed:", session.error);
    return { error: session.error };
  }

  await createAdminClient()
    .from("org_gift_sends")
    .update({ payment_low_profile_id: session.data.lowProfileId })
    .eq("id", params.sendId);
  return { url: session.data.url };
}

/** Opens CardCom's page to save the organisation's card — nothing is charged. */
export async function startOrgCardCapture(params: {
  orgId: string;
  orgName: string;
  contactEmail: string;
  productName: string;
}): Promise<{ url: string } | { error: string }> {
  const ref = `${ORG_CARD_REF}${params.orgId}`;
  const session = await createLowProfile({
    // CardCom validates the card against an amount even when only saving it.
    amount: 1,
    returnValue: ref,
    productName: params.productName,
    operation: "CreateTokenOnly",
    customer: { fullName: params.orgName, email: params.contactEmail },
    ...callbackUrls(ref),
  });
  if (!session.success) {
    console.error("[startOrgCardCapture] CardCom session failed:", session.error);
    return { error: session.error };
  }
  return { url: session.data.url };
}

async function saveOrgCard(orgId: string, token: string, expiry?: string) {
  await createAdminClient()
    .from("organizations")
    .update({
      saved_card_token: token,
      saved_card_expiry: expiry ?? null,
      saved_card_added_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", orgId);
}

/**
 * CardCom says a session finished. Verified server-to-server before anything
 * is recorded — the redirect and the webhook are both just claims — and safe
 * to run twice, since both usually arrive. Returns where to send the payer.
 */
export async function completeOrgSession(lowProfileId: string, ref: string): Promise<string> {
  const isGift = ref.startsWith(GIFT_REF);
  const id = ref.slice(isGift ? GIFT_REF.length : ORG_CARD_REF.length);
  const failed = isGift
    ? `/business/send?payment=failed`
    : `/business/dashboard/retainer?card=failed`;

  const result = await getLowProfileResult(lowProfileId);
  if (!result.success) {
    console.error("[completeOrgSession] verify failed:", result.error);
    return failed;
  }
  if (result.data.returnValue && result.data.returnValue !== ref) {
    console.error("[completeOrgSession] reference mismatch:", { ref, echoed: result.data.returnValue });
    return failed;
  }

  const admin = createAdminClient();

  if (!isGift) {
    if (!result.data.token) return failed;
    await saveOrgCard(id, result.data.token, result.data.tokenExpiry);
    return `/business/dashboard/retainer?card=ok`;
  }

  // ── A gift send ────────────────────────────────────────────────────
  const { data: send } = await admin
    .from("org_gift_sends")
    .select("id, org_id, total_amount, send_on, payment_status")
    .eq("id", id)
    .maybeSingle();
  if (!send) return failed;
  const done = `/business/send/complete?id=${send.id as string}`;
  if (send.payment_status === "paid") return done;

  if (!result.data.transactionId) {
    await admin
      .from("org_gift_sends")
      .update({ payment_status: "failed" })
      .eq("id", id)
      .eq("payment_status", "pending");
    return failed;
  }
  const expected = Number(send.total_amount);
  if (result.data.chargedAmount !== undefined && Math.abs(result.data.chargedAmount - expected) > 0.01) {
    console.error("[completeOrgSession] charged amount differs:", { expected, charged: result.data.chargedAmount });
    return failed;
  }

  // Claimed on the pending → paid transition, so only one of the redirect and
  // the webhook goes on to send emails.
  const { data: claimed } = await admin
    .from("org_gift_sends")
    .update({
      payment_status: "paid",
      payment_transaction_id: result.data.transactionId,
      paid_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("payment_status", "pending")
    .select("id");
  if (!claimed || claimed.length === 0) return done;

  // Client notes 2026-10-19/20 — the payment step, as an operational CRM event.
  syncOrgEventToCrm(
    "b2b_payment_completed",
    send.org_id as string,
    { eventId: `b2b_payment_completed:gift:${id}` },
    { payment_type: "heali_gifts", amount: expected, transaction_id: result.data.transactionId }
  );

  if (result.data.token) await saveOrgCard(send.org_id as string, result.data.token, result.data.tokenExpiry);
  await emailGiftInvoice(id);
  // A scheduled send is mailed on its date by the daily job; the rest go now.
  if (!send.send_on) await deliverGiftSend(id);
  return done;
}

/** The payer bailed out or the card was declined on CardCom's page. */
export async function failOrgSession(ref: string): Promise<string> {
  if (ref.startsWith(GIFT_REF)) {
    await createAdminClient()
      .from("org_gift_sends")
      .update({ payment_status: "failed" })
      .eq("id", ref.slice(GIFT_REF.length))
      .eq("payment_status", "pending");
    return `/business/send?payment=failed`;
  }
  return `/business/dashboard/retainer?card=failed`;
}
