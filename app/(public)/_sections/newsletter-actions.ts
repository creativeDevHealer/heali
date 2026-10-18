"use server";

import { z } from "zod";
import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { isCrmEnabled, syncLeadToCrm } from "@/lib/crm/gohighlevel";
import { isMissingTableError } from "@/lib/supabase/schema-errors";

/**
 * The homepage newsletter form — Figma §6.9. It used to clear the field and
 * keep nothing.
 *
 * The address is stored once (lowercased, deduped by the table's unique key)
 * with the service role, and a new one is sent to the CRM, where the marketing
 * team mails from and handles unsubscribes. The answer is the same for a new
 * address and one already on the list, so the form can't be used to find out
 * who is subscribed.
 *
 * Before db/migrations/2026-10-content.sql has run there is no table: the CRM
 * is then the only record, and without a CRM either the signup is refused
 * rather than silently dropped.
 */
export async function subscribeToNewsletter(email: string): Promise<{ success: boolean; error?: string }> {
  const tErrors = await getTranslations("errors");
  const tActions = await getTranslations("actionErrors");
  const t = await getTranslations("contentPlus.newsletter");

  const address = String(email ?? "").trim().toLowerCase();
  if (!z.string().email().max(320).safeParse(address).success) {
    return { success: false, error: tErrors("invalidEmail") };
  }

  // Per visitor: a script can't flood the table or the CRM through the form.
  const rl = await checkRateLimit({ bucket: "newsletter", max: 5, windowSeconds: 600 });
  if (!rl.success) {
    return { success: false, error: tActions("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const locale = await getLocale();
  const admin = createAdminClient();
  const { data: existing } = await admin.from("newsletter_signups")
    .select("id, unsubscribed_at").eq("email", address).maybeSingle();
  if (existing?.unsubscribed_at) {
    const { error } = await admin.from("newsletter_signups")
      .update({ unsubscribed_at: null, locale }).eq("id", existing.id);
    if (error) return { success: false, error: t("failed") };
    syncLeadToCrm("newsletter_signup", { email: address }, { locale, signup_source: "homepage" });
    return { success: true };
  }

  const { data, error } = await admin
    .from("newsletter_signups")
    .upsert({ email: address, locale, source: "homepage" }, { onConflict: "email", ignoreDuplicates: true })
    .select("id");

  if (error) {
    if (!isMissingTableError(error)) console.error("[subscribeToNewsletter] insert failed:", error);
    if (!isCrmEnabled()) return { success: false, error: t("failed") };
    syncLeadToCrm("newsletter_signup", { email: address }, { locale, signup_source: "homepage" });
    return { success: true };
  }

  // Only a new address goes to the CRM; a repeat was sent the first time.
  if (data && data.length > 0) {
    syncLeadToCrm("newsletter_signup", { email: address }, { locale, signup_source: "homepage" });
  }
  return { success: true };
}
