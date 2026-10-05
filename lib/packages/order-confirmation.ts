import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { localeForEmail, localeForUser } from "@/lib/email/locale";
import {
  giftOrderConfirmationEmail,
  packageOrderConfirmationEmail,
} from "@/lib/email/account-templates";
import { localisedNameMap, localisedPackage, type LocalisablePackage } from "@/lib/taxonomy/localised";
import { packageOrderNumber } from "@/lib/packages/order-number";
import { redeemHref } from "@/lib/packages/redeem-link";
import { publicSiteUrl } from "@/lib/site-url";
import type { ScopeSnapshot } from "@/lib/packages/scope";
import type { ValidatedGift, ValidatedPurchase } from "@/lib/packages/fulfil";
import type { Locale } from "@/i18n/request";

/**
 * The order confirmation, with an order number, for every package purchase and
 * gift — client notes 2026-10-04: "we bought packages and got no order
 * confirmation with a number".
 *
 * Sent by lib/packages/fulfil.ts once the purchase exists — straight away
 * when CardCom is off, after CardCom confirms the charge when it is on (CardCom
 * separately emails its tax invoice). Best-effort: the purchase has already
 * been recorded, so a failed send is logged and never undoes it.
 */

/** What the package can be booked for, by name — specialties first, being the narrower limit. */
async function coverageNames(limits: ScopeSnapshot, locale: Locale): Promise<string[]> {
  const specialtyIds = limits.specialty_ids ?? [];
  const useSpecialties = specialtyIds.length > 0;
  const ids = useSpecialties ? specialtyIds : limits.domain_ids;
  if (ids.length === 0) return [];
  const { data } = await createAdminClient()
    .from(useSpecialties ? "specialties" : "treatment_domains")
    .select("id, name, name_en")
    .in("id", ids);
  const names = localisedNameMap(data as { id: string; name: string; name_en?: string | null }[], locale);
  return ids.map((id) => names.get(id) ?? "").filter(Boolean);
}

/** A package bought for oneself. `row` is the patient_packages row just created (`*`). */
export async function sendPackageOrderConfirmation(
  purchase: ValidatedPurchase,
  row: Record<string, unknown>,
  total: number
): Promise<void> {
  try {
    if (!purchase.buyerEmail) return;
    const locale = await localeForUser(purchase.buyerId);
    const id = row.id as string;
    const base = publicSiteUrl();
    const template = packageOrderConfirmationEmail({
      name: purchase.buyerFullName ?? "",
      orderNumber: packageOrderNumber({ id, order_number: row.order_number }),
      packageName: localisedPackage(purchase.pkg as unknown as LocalisablePackage, locale).name,
      sessions: purchase.sessions,
      pricePerSession: Number(purchase.pkg.price_per_treatment),
      total,
      coverage: await coverageNames(purchase.limits, locale),
      redeemLink: `${base}${redeemHref(id)}`,
      walletLink: `${base}/wallet`,
      locale,
    });
    const sent = await sendEmail({ to: purchase.buyerEmail, ...template });
    if (!sent.success) console.error("[sendPackageOrderConfirmation] not sent:", sent.error, id);
  } catch (err) {
    console.error("[sendPackageOrderConfirmation] failed:", err);
  }
}

/** A gift — the confirmation goes to whoever paid. `row` is the package_gifts row just created (`*`). */
export async function sendGiftOrderConfirmation(
  gift: ValidatedGift,
  row: Record<string, unknown>,
  total: number
): Promise<void> {
  try {
    if (!gift.buyerEmail) return;
    const locale = gift.buyerId
      ? await localeForUser(gift.buyerId)
      : await localeForEmail(gift.buyerEmail);
    const template = giftOrderConfirmationEmail({
      buyerName: gift.buyerFullName ?? "",
      orderNumber: packageOrderNumber({ id: row.id as string, order_number: row.order_number }),
      packageName: localisedPackage(gift.pkg as unknown as LocalisablePackage, locale).name,
      sessions: gift.sessions,
      total,
      recipientName: gift.recipientName,
      deliveryMethod: gift.deliveryMethod,
      recipientContact: gift.recipientContact,
      sendOn: gift.sendOn,
      locale,
    });
    const sent = await sendEmail({ to: gift.buyerEmail, ...template });
    if (!sent.success) console.error("[sendGiftOrderConfirmation] not sent:", sent.error, row.id);
  } catch (err) {
    console.error("[sendGiftOrderConfirmation] failed:", err);
  }
}
