import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { orgGiftEmail } from "@/lib/email/templates";
import { orgInvoiceEmail } from "@/lib/email/b2b-templates";
import { localeForEmail, localesForEmails } from "@/lib/email/locale";
import { fetchB2bSettings, localisedGiftPackage } from "@/lib/settings/b2b";
import { publicSiteUrl } from "@/lib/site-url";

/**
 * Delivering an organisation's gift send — the one place its recipients are
 * mailed, whichever way the send got here: sent straight away without card
 * payments, confirmed by CardCom, or reaching its scheduled date.
 *
 * The send is claimed first (`sent_at` stamped only while still empty), so a
 * payment webhook arriving alongside the redirect, or a job re-run, can never
 * mail the same gift twice.
 */
export async function deliverGiftSend(sendId: string): Promise<{ sent: number; skipped?: string }> {
  const admin = createAdminClient();

  const { data: claimed } = await admin
    .from("org_gift_sends")
    .update({ sent_at: new Date().toISOString() })
    .eq("id", sendId)
    .is("sent_at", null)
    .select("id, package_label, package_key, amount_per_employee, greeting_message, organizations!inner ( legal_name, trade_name )");
  const send = claimed?.[0];
  if (!send) return { sent: 0, skipped: "already sent" };

  const { data: recipients } = await admin
    .from("org_gift_recipients")
    .select("full_name, email, claim_token")
    .eq("gift_send_id", sendId);

  const org = send.organizations as unknown as { legal_name: string; trade_name: string | null };
  const orgName = org.trade_name || org.legal_name;
  const base = publicSiteUrl();

  // The whole roster in one round trip — asking per recipient would turn a
  // single send into one query per employee. Anyone with no Heali account
  // simply isn't in the map and gets Hebrew.
  const locales = await localesForEmails(
    (recipients ?? []).map((r: Record<string, unknown>) => (r.email as string) ?? "")
  );

  // The send stores which package it was for, so it can be named in each
  // recipient's language. A send from before that column existed has no key
  // and keeps its stored Hebrew label.
  const settings = await fetchB2bSettings();
  const pkg = send.package_key
    ? settings.giftPackages.find((p) => p.key === send.package_key)
    : undefined;

  await Promise.all(
    (recipients ?? []).map((r: Record<string, unknown>) => {
      const email = r.email as string;
      const locale = locales.get(email.trim().toLowerCase()) ?? "he";
      const template = orgGiftEmail({
        fullName: r.full_name as string,
        orgName,
        packageLabel: pkg ? localisedGiftPackage(pkg, locale).label : (send.package_label as string),
        amount: Number(send.amount_per_employee),
        claimLink: `${base}/claim/${r.claim_token as string}`,
        greeting: (send.greeting_message as string | null) ?? null,
        locale,
      });
      // One bad address shouldn't fail the whole send — the gift is already
      // recorded and the recipient can be re-sent from history.
      return sendEmail({ to: email, subject: template.subject, html: template.html });
    })
  );

  return { sent: recipients?.length ?? 0 };
}

/**
 * #84 — the invoice notice to the organisation's HR contact for a gift send,
 * linking to its invoice page. Sent once the send is paid for (or created,
 * where card payments aren't connected).
 */
export async function emailGiftInvoice(sendId: string): Promise<void> {
  const admin = createAdminClient();
  const { data: send } = await admin
    .from("org_gift_sends")
    .select("id, package_label, package_key, recipient_count, total_amount, organizations!inner ( legal_name, trade_name, contact_email )")
    .eq("id", sendId)
    .maybeSingle();
  if (!send) return;

  const org = send.organizations as unknown as {
    legal_name: string;
    trade_name: string | null;
    contact_email: string | null;
  };
  if (!org.contact_email) return;

  // Org-facing mail follows the HR contact's own stored preference.
  const locale = await localeForEmail(org.contact_email);
  const settings = await fetchB2bSettings();
  const pkg = send.package_key
    ? settings.giftPackages.find((p) => p.key === send.package_key)
    : undefined;
  const label = pkg ? localisedGiftPackage(pkg, locale).label : (send.package_label as string);
  const count = Number(send.recipient_count) || 0;

  const invoice = orgInvoiceEmail({
    orgName: org.trade_name || org.legal_name,
    description:
      locale === "en"
        ? `Heali Gifts — ${label} — ${count} ${count === 1 ? "employee" : "employees"}`
        : `Heali Gifts — ${label} — ${count} ${count === 1 ? "עובד" : "עובדים"}`,
    amount: Number(send.total_amount),
    invoiceLink: `${publicSiteUrl()}/business/dashboard/budget/invoice/gift/${send.id as string}`,
    locale,
  });
  await sendEmail({ to: org.contact_email, subject: invoice.subject, html: invoice.html });
}
