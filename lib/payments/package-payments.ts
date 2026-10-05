import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { createLowProfile, getLowProfileResult } from "@/lib/payments/cardcom";
import { publicSiteUrl } from "@/lib/site-url";
import {
  fulfilGiftPurchase,
  fulfilPackagePurchase,
  type ValidatedGift,
  type ValidatedPurchase,
} from "@/lib/packages/fulfil";

/**
 * Package purchases through CardCom (client notes, 2026-09-17: "connect
 * CardCom now, so the full purchase flow, invoice and everything can be
 * reviewed"). Until now a package was simply granted — the charge was the
 * outstanding integration.
 *
 * The validated purchase waits in `package_checkouts` while the buyer is on
 * CardCom's page. Only when CardCom confirms the charge — verified server to
 * server, since the redirect and the webhook are both just claims — is the
 * package (or the gift) created, with the transaction id kept for a refund
 * (Terms §9). Both callbacks usually arrive; the pending → paid update lets
 * exactly one of them fulfil it.
 *
 * The reference is "pkg:<checkout id>", so the shared CardCom routes can tell it
 * from a booking (plain id) and an organisation payment.
 */

export const PACKAGE_REF = "pkg:";

export function isPackagePaymentRef(ref: string | null | undefined): ref is string {
  return Boolean(ref && ref.startsWith(PACKAGE_REF));
}

type Checkout =
  | { kind: "self"; payload: ValidatedPurchase }
  | { kind: "gift"; payload: ValidatedGift };

/**
 * Where the buyer lands afterwards, which shows the outcome: the wallet for a
 * package of their own — where "my packages" lives since client notes
 * 2026-10-04 (part 3) — and the packages page for a gift (the buyer may have no
 * account) or a failure (to try again).
 */
function landingFor(kind: "self" | "gift", outcome: "ok" | "failed", amount?: number): string {
  if (outcome === "failed") return "/packages?payment=failed";
  const value = amount !== undefined ? `&value=${amount}` : "";
  return kind === "self" ? `/wallet?payment=ok${value}` : `/packages?payment=gift_ok${value}`;
}

/** Records the purchase and opens CardCom's page for it. */
export async function startPackageCheckout(params: {
  checkout: Checkout;
  amount: number;
  productName: string;
  customer: { fullName: string; email: string };
}): Promise<{ url: string } | { error: string }> {
  const admin = createAdminClient();
  const { checkout } = params;
  const { data: row, error } = await admin
    .from("package_checkouts")
    .insert({
      kind: checkout.kind,
      buyer_id: checkout.payload.buyerId,
      payload: checkout.payload,
      amount: params.amount,
    })
    .select("id")
    .single();
  if (error || !row) {
    console.error("[startPackageCheckout] insert failed:", error);
    return { error: "checkout" };
  }

  const ref = `${PACKAGE_REF}${row.id as string}`;
  const base = publicSiteUrl();
  const encoded = encodeURIComponent(ref);
  const session = await createLowProfile({
    amount: params.amount,
    returnValue: ref,
    productName: params.productName,
    operation: "ChargeOnly",
    customer: params.customer,
    // A tax invoice + receipt, emailed to the buyer by CardCom.
    document: {
      name: params.customer.fullName,
      email: params.customer.email,
      description: params.productName,
    },
    successRedirectUrl: `${base}/api/cardcom/success?ref=${encoded}`,
    failedRedirectUrl: `${base}/api/cardcom/failure?ref=${encoded}`,
    webHookUrl: `${base}/api/cardcom/webhook`,
  });
  if (!session.success) {
    console.error("[startPackageCheckout] CardCom session failed:", session.error);
    await admin.from("package_checkouts").update({ status: "failed" }).eq("id", row.id);
    return { error: session.error };
  }

  await admin
    .from("package_checkouts")
    .update({ low_profile_id: session.data.lowProfileId, updated_at: new Date().toISOString() })
    .eq("id", row.id);
  return { url: session.data.url };
}

/**
 * CardCom says a package session finished: verify it, then create what was
 * bought. Safe to run twice. Returns where to send the buyer.
 */
export async function completePackageSession(lowProfileId: string, ref: string): Promise<string> {
  const id = ref.slice(PACKAGE_REF.length);
  const admin = createAdminClient();
  const { data: checkout } = await admin
    .from("package_checkouts")
    .select("id, kind, payload, amount, status")
    .eq("id", id)
    .maybeSingle();
  if (!checkout) return "/packages?payment=failed";
  const kind = checkout.kind as "self" | "gift";
  const amount = Number(checkout.amount);

  // Already fulfilled by the other callback.
  if (checkout.status === "paid") return landingFor(kind, "ok", amount);

  const result = await getLowProfileResult(lowProfileId);
  if (!result.success) {
    console.error("[completePackageSession] verify failed:", result.error);
    return landingFor(kind, "failed");
  }
  if (result.data.returnValue && result.data.returnValue !== ref) {
    console.error("[completePackageSession] reference mismatch:", { ref, echoed: result.data.returnValue });
    return landingFor(kind, "failed");
  }
  // A charging session that didn't move money is not a purchase.
  if (!result.data.transactionId) {
    await failPackageCheckout(id);
    return landingFor(kind, "failed");
  }

  const { data: claimed } = await admin
    .from("package_checkouts")
    .update({
      status: "paid",
      low_profile_id: lowProfileId,
      payment_transaction_id: result.data.transactionId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "pending")
    .select("id");
  // The other callback got here first and is fulfilling it.
  if (!claimed || claimed.length === 0) return landingFor(kind, "ok", amount);

  const resultId =
    kind === "self"
      ? await fulfilPackagePurchase(checkout.payload as ValidatedPurchase, result.data.transactionId)
      : await fulfilGiftPurchase(checkout.payload as ValidatedGift, result.data.transactionId);

  if (!resultId) {
    // Paid but not created: the checkout row keeps the payload and the
    // transaction, so an admin can finish it by hand or refund it.
    console.error("[completePackageSession] PAID BUT NOT FULFILLED — checkout", id);
    return landingFor(kind, "failed");
  }

  await admin
    .from("package_checkouts")
    .update({ result_id: resultId, updated_at: new Date().toISOString() })
    .eq("id", id);
  return landingFor(kind, "ok", amount);
}

async function failPackageCheckout(id: string) {
  await createAdminClient()
    .from("package_checkouts")
    .update({ status: "failed", updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "pending");
}

/** The buyer left CardCom's page or the charge failed. */
export async function failPackageSession(ref: string): Promise<string> {
  await failPackageCheckout(ref.slice(PACKAGE_REF.length));
  return "/packages?payment=failed";
}
