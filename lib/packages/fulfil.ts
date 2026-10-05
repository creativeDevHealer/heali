import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { packageGiftEmail } from "@/lib/email/package-templates";
import { localeForEmail } from "@/lib/email/locale";
import { localisedPackage } from "@/lib/taxonomy/localised";
import { syncLeadToCrm } from "@/lib/crm/gohighlevel";
import type { ScopeSnapshot } from "@/lib/packages/scope";
import type { LocalisablePackage } from "@/lib/taxonomy/localised";
import { publicSiteUrl } from "@/lib/site-url";
import {
  sendGiftOrderConfirmation,
  sendPackageOrderConfirmation,
} from "@/lib/packages/order-confirmation";

/**
 * Creating what a package purchase bought — split out of the server actions so
 * the CardCom callbacks can run it too (client notes, 2026-09-17: "connect
 * CardCom now, so the full purchase flow and invoice can be reviewed").
 *
 * With CardCom off, /packages calls these straight away, exactly as before.
 * With it on, the validated purchase waits in `package_checkouts` and these run
 * only once CardCom confirms the charge. Deliberately not server actions: a
 * browser must never be able to call them and skip the payment.
 */

/**
 * The catalogue row's scope, copied onto the purchase (P60.1) — what
 * scopeSnapshot returns once the choice is valid.
 */
export type PackageLimits = ScopeSnapshot;

/** A purchase that has passed every check in the server action. */
export interface ValidatedPurchase {
  buyerId: string;
  buyerEmail: string | null;
  buyerFullName: string | null;
  /** The catalogue row as read at checkout (`*`). */
  pkg: Record<string, unknown>;
  limits: PackageLimits;
  sessions: number;
}

export interface ValidatedGift {
  buyerId: string | null;
  /** A guest buyer's name and email — there is no users row to read them from. */
  guestName: string | null;
  guestEmail: string | null;
  /** For the CRM (the signed-in buyer's details). */
  buyerEmail: string | null;
  buyerFullName: string | null;
  pkg: Record<string, unknown>;
  limits: PackageLimits;
  sessions: number;
  recipientName: string;
  deliveryMethod: "email" | "sms";
  recipientContact: string;
  sendOn: string | null;
  personalMessage: string;
}

/** What the purchase costs — the buyer's count at the package's session price. */
export function purchaseAmount(pkg: Record<string, unknown>, sessions: number): number {
  return Number((sessions * Number(pkg.price_per_treatment)).toFixed(2));
}

/**
 * What was paid and how, recorded so a refund (Terms §9) knows the amount and
 * the transaction to refund. Only written once the 2026-10 packages migration
 * has run — `min_sessions` arrives with it, so its presence on the catalogue
 * row says the columns exist.
 */
function paymentFields(
  pkg: Record<string, unknown>,
  sessions: number,
  transactionId: string | null
): { amount_paid?: number; payment_transaction_id?: string } {
  if (!("min_sessions" in pkg)) return {};
  return {
    amount_paid: purchaseAmount(pkg, sessions),
    ...(transactionId ? { payment_transaction_id: transactionId } : {}),
  };
}

/** Adds the bought package to the buyer's wallet. Returns its id, or null. */
export async function fulfilPackagePurchase(
  purchase: ValidatedPurchase,
  transactionId: string | null = null
): Promise<string | null> {
  const { pkg, sessions } = purchase;
  const { data: created, error } = await createAdminClient()
    .from("patient_packages")
    .insert({
      patient_id: purchase.buyerId,
      package_id: pkg.id,
      package_name: pkg.name,
      ...purchase.limits,
      total_sessions: sessions,
      remaining_sessions: sessions,
      price_per_session: Number(pkg.price_per_treatment),
      ...paymentFields(pkg, sessions, transactionId),
      source: "self",
    })
    // `*` so the order number is read once its migration has run.
    .select("*")
    .single();

  if (error || !created) {
    console.error("[fulfilPackagePurchase] insert failed:", error);
    return null;
  }

  // Client notes 2026-10-04 — the order confirmation, with its number.
  await sendPackageOrderConfirmation(purchase, created, purchaseAmount(pkg, sessions));

  // Privacy Policy §12.2 — the purchase goes to the CRM. Queued after the
  // response; never affects the purchase.
  syncLeadToCrm(
    "package_purchased",
    { email: purchase.buyerEmail, fullName: purchase.buyerFullName },
    { package_name: pkg.name as string, sessions, price_per_session: Number(pkg.price_per_treatment) }
  );

  return created.id as string;
}

/**
 * P63 — records the gift and, unless it is scheduled, sends it. Nothing lands
 * in anyone's wallet: the package materialises when the recipient claims it.
 * Returns the gift's id, or null.
 */
export async function fulfilGiftPurchase(
  gift: ValidatedGift,
  transactionId: string | null = null
): Promise<string | null> {
  const admin = createAdminClient();
  const { pkg, sessions } = gift;

  const { data: row, error } = await admin
    .from("package_gifts")
    .insert({
      buyer_id: gift.buyerId,
      buyer_name: gift.buyerId ? null : gift.guestName,
      buyer_email: gift.buyerId ? null : gift.guestEmail,
      package_id: pkg.id,
      package_name: pkg.name,
      ...gift.limits,
      sessions,
      price_per_session: Number(pkg.price_per_treatment),
      ...paymentFields(pkg, sessions, transactionId),
      recipient_name: gift.recipientName,
      delivery_method: gift.deliveryMethod,
      recipient_contact: gift.recipientContact,
      send_on: gift.sendOn,
      sent_at: gift.sendOn ? null : new Date().toISOString(),
      personal_message: gift.personalMessage || null,
    })
    // `*` so the order number is read once its migration has run.
    .select("*")
    .single();

  if (error || !row) {
    console.error("[fulfilGiftPurchase] insert failed:", error);
    return null;
  }

  // A scheduled gift stays silent until its date; the daily job mails it.
  if (!gift.sendOn) {
    const { data: buyer } = gift.buyerId
      ? await admin.from("users").select("full_name").eq("id", gift.buyerId).maybeSingle()
      : { data: { full_name: gift.guestName } };

    // The recipient may have no Heali account at all, which correctly falls
    // back to Hebrew; an SMS gift has no address to look up in the first place.
    const recipientLocale =
      gift.deliveryMethod === "email" ? await localeForEmail(gift.recipientContact) : "he";
    const template = packageGiftEmail({
      recipientName: gift.recipientName,
      buyerName: (buyer?.full_name as string) ?? "",
      // The stored `package_name` above is the Hebrew snapshot the gift is
      // recorded under; what the recipient reads follows their own language.
      packageName: localisedPackage(pkg as unknown as LocalisablePackage, recipientLocale).name,
      sessions,
      personalMessage: gift.personalMessage,
      claimLink: `${publicSiteUrl()}/gift/${row.claim_token as string}`,
      locale: recipientLocale,
    });

    if (gift.deliveryMethod === "email") {
      await sendEmail({ to: gift.recipientContact, subject: template.subject, html: template.html });
    } else {
      // No SMS provider is configured; the send is recorded so the gift is not
      // lost, and delivery switches on with the provider.
      console.warn("[fulfilGiftPurchase] SMS delivery not configured — gift recorded:", row.id);
    }
  }

  // Client notes 2026-10-04 — the buyer's order confirmation, with its number.
  await sendGiftOrderConfirmation(gift, row, purchaseAmount(pkg, sessions));

  // Privacy Policy §12.2 — the buyer goes to the CRM (never the recipient,
  // who hasn't agreed to anything). Queued after the response; never affects
  // the gift.
  syncLeadToCrm(
    "gift_purchased",
    gift.buyerId
      ? { email: gift.buyerEmail, fullName: gift.buyerFullName }
      : { email: gift.guestEmail, fullName: gift.guestName },
    { package_name: pkg.name as string, sessions, price_per_session: Number(pkg.price_per_treatment) }
  );

  return row.id as string;
}
