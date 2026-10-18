"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { inngest } from "@/lib/inngest/client";
import { fetchManagedLifecycleCopy, saveManagedLifecycleCopy, type ManagedLifecycleCopy } from "@/lib/email/managed-lifecycle";

export interface EmailAdminData {
  templates: ManagedLifecycleCopy[];
  signupCounts: { all: number; he: number; en: number };
  campaigns: { id: string; subject: string; status: string; createdAt: string; localeFilter: string; recipients: number; sent: number; failed: number }[];
}

export async function fetchEmailAdminData(): Promise<EmailAdminData> {
  await requireAdmin();
  const admin = createAdminClient();
  const [templates, all, he, en, campaigns] = await Promise.all([
    fetchManagedLifecycleCopy(),
    admin.from("newsletter_signups").select("id", { count: "exact", head: true }).is("unsubscribed_at", null),
    admin.from("newsletter_signups").select("id", { count: "exact", head: true }).eq("locale", "he").is("unsubscribed_at", null),
    admin.from("newsletter_signups").select("id", { count: "exact", head: true }).eq("locale", "en").is("unsubscribed_at", null),
    admin.from("admin_email_campaigns").select("id, subject, status, created_at, locale_filter")
      .order("created_at", { ascending: false }).limit(15),
  ]);
  if (all.error || he.error || en.error || campaigns.error) throw new Error("Email data unavailable. Apply db/migrations/2026-10-admin-email.sql.");
  const rows = await Promise.all((campaigns.data ?? []).map(async (campaign) => {
    const [allCount, sentCount, failedCount] = await Promise.all([
      admin.from("admin_email_campaign_recipients").select("signup_id", { count: "exact", head: true }).eq("campaign_id", campaign.id),
      admin.from("admin_email_campaign_recipients").select("signup_id", { count: "exact", head: true }).eq("campaign_id", campaign.id).eq("status", "sent"),
      admin.from("admin_email_campaign_recipients").select("signup_id", { count: "exact", head: true }).eq("campaign_id", campaign.id).eq("status", "failed"),
    ]);
    return {
      id: campaign.id as string,
      subject: campaign.subject as string,
      status: campaign.status as string,
      createdAt: campaign.created_at as string,
      localeFilter: campaign.locale_filter as string,
      recipients: allCount.count ?? 0,
      sent: sentCount.count ?? 0,
      failed: failedCount.count ?? 0,
    };
  }));
  return { templates, signupCounts: { all: all.count ?? 0, he: he.count ?? 0, en: en.count ?? 0 }, campaigns: rows };
}

export async function saveEmailTemplates(rows: ManagedLifecycleCopy[]): Promise<{ success: boolean }> {
  await requireAdmin();
  return { success: await saveManagedLifecycleCopy(rows) };
}

export async function sendNewsletter(input: {
  requestId: string;
  subject: string;
  body: string;
  localeFilter: "all" | "he" | "en";
}): Promise<{ success: boolean; error?: string; campaignId?: string; recipientCount?: number }> {
  const user = await requireAdmin();
  const subject = input.subject.trim();
  const body = input.body.trim();
  if (!/^[0-9a-f-]{36}$/i.test(input.requestId) || !subject || subject.length > 160 ||
      !body || body.length > 10000 || !["all", "he", "en"].includes(input.localeFilter)) {
    return { success: false, error: "Check the subject, message and audience." };
  }
  const admin = createAdminClient();
  const { data: existing } = await admin.from("admin_email_campaigns")
    .select("id").eq("id", input.requestId).maybeSingle();
  if (existing) return { success: true, campaignId: existing.id };

  const recipients: { id: string; email: string; locale: string }[] = [];
  for (let offset = 0; ; offset += 500) {
    let query = admin.from("newsletter_signups").select("id, email, locale")
      .is("unsubscribed_at", null).order("id").range(offset, offset + 499);
    if (input.localeFilter !== "all") query = query.eq("locale", input.localeFilter);
    const { data, error } = await query;
    if (error) return { success: false, error: "Could not load newsletter subscribers." };
    recipients.push(...(data ?? []) as typeof recipients);
    if ((data ?? []).length < 500) break;
  }
  if (recipients.length === 0) return { success: false, error: "No subscribers match this audience." };

  const { error: campaignError } = await admin.from("admin_email_campaigns").insert({
    id: input.requestId, subject, body, locale_filter: input.localeFilter,
    created_by: user.id, status: "queued",
  });
  if (campaignError) return { success: false, error: "Could not create the campaign." };

  for (let offset = 0; offset < recipients.length; offset += 200) {
    const { error } = await admin.from("admin_email_campaign_recipients").insert(
      recipients.slice(offset, offset + 200).map((recipient) => ({
        campaign_id: input.requestId,
        signup_id: recipient.id,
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
  await admin.from("admin_email_campaign_recipients")
    .update({ status: "pending", last_error: null }).eq("campaign_id", campaignId).in("status", ["failed", "processing"]);
  await admin.from("admin_email_campaigns").update({ status: "queued", completed_at: null }).eq("id", campaignId);
  await inngest.send({ name: "admin/newsletter.send", data: { campaignId } });
  return { success: true };
}
