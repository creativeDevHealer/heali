"use server";

import { getLocale } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { inngest } from "@/lib/inngest/client";
import { isMissingColumnError, isMissingTableError } from "@/lib/supabase/schema-errors";
import {
  fetchManagedLifecycleCopy,
  isValidManagedCopy,
  saveManagedLifecycleCopy,
  type ManagedEmailKind,
  type ManagedLifecycleCopy,
} from "@/lib/email/managed-lifecycle";
import { renderManagedEmailPreview } from "@/lib/email/managed-email-preview";
import {
  accountAudiencesReady,
  audienceFilterRecord,
  parseNewsletterAudience,
  resolveNewsletterAudience,
  type NewsletterAudience,
  type NewsletterLocaleFilter,
} from "@/lib/email/newsletter-audiences";
import type { Locale } from "@/i18n/request";

export interface EmailAdminData {
  templates: ManagedLifecycleCopy[];
  signupCounts: { all: number; he: number; en: number };
  campaigns: {
    id: string; subject: string; status: string; createdAt: string; localeFilter: string;
    audience: NewsletterAudience["kind"]; recipients: number; sent: number; failed: number;
  }[];
  /** Choices for the audience filters — client notes 2026-10-25. */
  options: {
    cities: string[];
    packages: { id: string; name: string }[];
    domains: { id: string; name: string }[];
  };
  /** False until db/migrations/2026-10-admin-email-audiences.sql has run. */
  accountAudiencesReady: boolean;
}

const RECIPIENT_TABLE = {
  subscribers: { table: "admin_email_campaign_recipients", key: "signup_id" },
  accounts: { table: "admin_email_campaign_user_recipients", key: "user_id" },
} as const;

function recipientTable(audience: string) {
  return audience === "patients" || audience === "practitioners" ? RECIPIENT_TABLE.accounts : RECIPIENT_TABLE.subscribers;
}

async function filterOptions(locale: Locale): Promise<EmailAdminData["options"]> {
  const admin = createAdminClient();
  const [cities, packages, domains] = await Promise.all([
    admin.from("cities").select("name").order("name").limit(2000),
    admin.from("treatment_packages").select("*").order("created_at", { ascending: false }).limit(500),
    admin.from("treatment_domains").select("id, name, name_en").eq("is_active", true).order("name").limit(500),
  ]);
  const pick = (row: Record<string, unknown>) =>
    String((locale === "en" && row.name_en) || row.name || "");
  return {
    cities: [...new Set((cities.data ?? []).map((row) => String(row.name ?? "").trim()).filter(Boolean))],
    packages: (packages.data ?? []).map((row) => ({ id: row.id as string, name: pick(row) })),
    domains: (domains.data ?? []).map((row) => ({ id: row.id as string, name: pick(row) })),
  };
}

export async function fetchEmailAdminData(): Promise<EmailAdminData> {
  await requireAdmin();
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;
  const [templates, all, he, en, campaigns, options, ready] = await Promise.all([
    fetchManagedLifecycleCopy(),
    admin.from("newsletter_signups").select("id", { count: "exact", head: true }).is("unsubscribed_at", null),
    admin.from("newsletter_signups").select("id", { count: "exact", head: true }).eq("locale", "he").is("unsubscribed_at", null),
    admin.from("newsletter_signups").select("id", { count: "exact", head: true }).eq("locale", "en").is("unsubscribed_at", null),
    // `*` so `audience` is read once the audiences migration has run, and not asked for before.
    admin.from("admin_email_campaigns").select("*")
      .order("created_at", { ascending: false }).limit(15),
    filterOptions(locale),
    accountAudiencesReady(),
  ]);
  if (all.error || he.error || en.error || campaigns.error) throw new Error("Email data unavailable. Apply db/migrations/2026-10-admin-email.sql.");
  const rows = await Promise.all((campaigns.data ?? []).map(async (campaign) => {
    const audience = (campaign.audience as NewsletterAudience["kind"] | undefined) ?? "subscribers";
    const { table, key } = recipientTable(audience);
    const [allCount, sentCount, failedCount] = await Promise.all([
      admin.from(table).select(key, { count: "exact", head: true }).eq("campaign_id", campaign.id),
      admin.from(table).select(key, { count: "exact", head: true }).eq("campaign_id", campaign.id).eq("status", "sent"),
      admin.from(table).select(key, { count: "exact", head: true }).eq("campaign_id", campaign.id).eq("status", "failed"),
    ]);
    return {
      id: campaign.id as string,
      subject: campaign.subject as string,
      status: campaign.status as string,
      createdAt: campaign.created_at as string,
      localeFilter: campaign.locale_filter as string,
      audience,
      recipients: allCount.count ?? 0,
      sent: sentCount.count ?? 0,
      failed: failedCount.count ?? 0,
    };
  }));
  return {
    templates,
    signupCounts: { all: all.count ?? 0, he: he.count ?? 0, en: en.count ?? 0 },
    campaigns: rows,
    options,
    accountAudiencesReady: ready,
  };
}

export async function saveEmailTemplates(rows: ManagedLifecycleCopy[]): Promise<{ success: boolean }> {
  await requireAdmin();
  return { success: await saveManagedLifecycleCopy(rows) };
}

/**
 * The email as it would go out with this (unsaved) copy — client notes
 * 2026-10-25: admin edits the automatic emails and sees them before saving.
 */
export async function previewEmailTemplate(input: ManagedLifecycleCopy): Promise<{ subject: string; html: string } | null> {
  await requireAdmin();
  if (!isValidManagedCopy(input)) return null;
  return renderManagedEmailPreview(input.kind as ManagedEmailKind, input.locale, {
    subject: input.subject,
    introduction: input.introduction,
  });
}

function isLocaleFilter(value: unknown): value is NewsletterLocaleFilter {
  return value === "all" || value === "he" || value === "en";
}

/**
 * How many people the campaign would reach — the live count on the compose
 * form. Runs the same resolution as sending, consent rules included.
 */
export async function countNewsletterAudience(
  audienceInput: unknown,
  localeFilter: NewsletterLocaleFilter
): Promise<{ success: boolean; count: number }> {
  await requireAdmin();
  const audience = parseNewsletterAudience(audienceInput);
  if (!audience || !isLocaleFilter(localeFilter)) return { success: false, count: 0 };
  try {
    return { success: true, count: (await resolveNewsletterAudience(audience, localeFilter)).length };
  } catch (error) {
    console.error("[admin-email] audience count failed:", error);
    return { success: false, count: 0 };
  }
}

export async function sendNewsletter(input: {
  requestId: string;
  subject: string;
  body: string;
  localeFilter: NewsletterLocaleFilter;
  /** Omitted = the newsletter list, as before audiences existed. */
  audience?: NewsletterAudience;
}): Promise<{ success: boolean; error?: string; campaignId?: string; recipientCount?: number }> {
  const user = await requireAdmin();
  const subject = input.subject.trim();
  const body = input.body.trim();
  const audience = parseNewsletterAudience(input.audience ?? { kind: "subscribers" });
  if (!/^[0-9a-f-]{36}$/i.test(input.requestId) || !subject || subject.length > 160 ||
      !body || body.length > 10000 || !isLocaleFilter(input.localeFilter) || !audience) {
    return { success: false, error: "Check the subject, message and audience." };
  }
  const admin = createAdminClient();
  const { data: existing } = await admin.from("admin_email_campaigns")
    .select("id").eq("id", input.requestId).maybeSingle();
  if (existing) return { success: true, campaignId: existing.id };

  const accounts = audience.kind !== "subscribers";
  if (accounts && !(await accountAudiencesReady())) {
    return { success: false, error: "Sending to patients or therapists needs db/migrations/2026-10-admin-email-audiences.sql." };
  }

  let recipients: Awaited<ReturnType<typeof resolveNewsletterAudience>>;
  try {
    recipients = await resolveNewsletterAudience(audience, input.localeFilter);
  } catch (error) {
    console.error("[admin-email] audience load failed:", error);
    return { success: false, error: "Could not load the audience." };
  }
  if (recipients.length === 0) return { success: false, error: "No one matches this audience." };

  // A subscriber campaign is written exactly as before, so it still works
  // before the audiences migration adds the columns below.
  const { error: campaignError } = await admin.from("admin_email_campaigns").insert({
    id: input.requestId, subject, body, locale_filter: input.localeFilter,
    created_by: user.id, status: "queued",
    ...(accounts ? { audience: audience.kind, audience_filter: audienceFilterRecord(audience) } : {}),
  });
  if (campaignError) {
    if (isMissingColumnError(campaignError)) {
      return { success: false, error: "Sending to patients or therapists needs db/migrations/2026-10-admin-email-audiences.sql." };
    }
    return { success: false, error: "Could not create the campaign." };
  }

  const { table, key } = recipientTable(audience.kind);
  for (let offset = 0; offset < recipients.length; offset += 200) {
    const { error } = await admin.from(table).insert(
      recipients.slice(offset, offset + 200).map((recipient) => ({
        campaign_id: input.requestId,
        [key]: recipient.id,
        email: recipient.email,
        locale: recipient.locale,
      }))
    );
    if (error) {
      await admin.from("admin_email_campaigns").delete().eq("id", input.requestId);
      return { success: false, error: "Could not prepare all campaign recipients." };
    }
  }

  try {
    await inngest.send({ name: "admin/newsletter.send", data: { campaignId: input.requestId } });
  } catch (error) {
    console.error("[admin-email] queue failed:", error);
    return { success: false, error: "Campaign saved but dispatch failed. Retry it from the campaign list." };
  }
  return { success: true, campaignId: input.requestId, recipientCount: recipients.length };
}

export async function retryNewsletter(campaignId: string): Promise<{ success: boolean }> {
  await requireAdmin();
  if (!/^[0-9a-f-]{36}$/i.test(campaignId)) return { success: false };
  const admin = createAdminClient();
  const { data: campaign } = await admin.from("admin_email_campaigns")
    .select("id, status").eq("id", campaignId).maybeSingle();
  if (!campaign || campaign.status === "sending") return { success: false };
  for (const { table } of Object.values(RECIPIENT_TABLE)) {
    const { error } = await admin.from(table)
      .update({ status: "pending", last_error: null }).eq("campaign_id", campaignId).in("status", ["failed", "processing"]);
    // The account table may not exist yet; a subscriber campaign doesn't need it.
    if (error && !isMissingTableError(error)) return { success: false };
  }
  await admin.from("admin_email_campaigns").update({ status: "queued", completed_at: null }).eq("id", campaignId);
  await inngest.send({ name: "admin/newsletter.send", data: { campaignId } });
  return { success: true };
}
