import { inngest } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { newsletterUnsubscribeHeaders, newsletterUnsubscribeUrl } from "@/lib/email/marketing";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] ?? char);
}

export const dispatchAdminNewsletter = inngest.createFunction(
  { id: "dispatch-admin-newsletter", retries: 2, concurrency: { limit: 1, key: "event.data.campaignId" } },
  { event: "admin/newsletter.send" },
  async ({ event, step }) => {
    const campaignId = String(event.data.campaignId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(campaignId)) return { skipped: "invalid campaign" };
    const admin = createAdminClient();
    const { data: campaign } = await admin.from("admin_email_campaigns")
      .select("id, subject, body").eq("id", campaignId).maybeSingle();
    if (!campaign) return { skipped: "campaign missing" };
    await admin.from("admin_email_campaigns").update({ status: "sending" }).eq("id", campaignId);

    for (let batch = 0; batch < 1000; batch++) {
      const processed = await step.run(`newsletter-batch-${batch}`, async () => {
        const db = createAdminClient();
        const { data: recipients, error } = await db.from("admin_email_campaign_recipients")
          .select("signup_id, email, locale").eq("campaign_id", campaignId)
          .eq("status", "pending").limit(20);
        if (error) throw error;
        if (!recipients?.length) return 0;

        for (const recipient of recipients) {
          const { data: claim } = await db.from("admin_email_campaign_recipients")
            .update({ status: "processing" })
            .eq("campaign_id", campaignId).eq("signup_id", recipient.signup_id)
            .eq("status", "pending").select("signup_id").maybeSingle();
          if (!claim) continue;

          const [{ data: signup }, { data: user }] = await Promise.all([
            db.from("newsletter_signups").select("unsubscribed_at").eq("id", recipient.signup_id).maybeSingle(),
            db.from("users").select("marketing_emails_opted_out_at, is_blocked")
              .eq("email", recipient.email).maybeSingle(),
          ]);
          if (!signup || signup.unsubscribed_at || user?.marketing_emails_opted_out_at || user?.is_blocked) {
            await db.from("admin_email_campaign_recipients")
              .update({ status: "skipped" }).eq("campaign_id", campaignId).eq("signup_id", recipient.signup_id);
            continue;
          }

          const unsubscribe = newsletterUnsubscribeUrl(recipient.signup_id);
          const body = escapeHtml(campaign.body).replace(/\n/g, "<br>");
          const html = `<div dir="${recipient.locale === "en" ? "ltr" : "rtl"}" style="font:16px/1.6 Arial,sans-serif;max-width:600px;margin:auto;color:#183c38"><h1 style="font-size:24px;color:#21544e">Heali</h1><p>${body}</p>${unsubscribe ? `<p style="margin-top:32px;font-size:12px"><a href="${escapeHtml(unsubscribe)}">${recipient.locale === "en" ? "Unsubscribe" : "הסרה מדיוור"}</a></p>` : ""}</div>`;
          const sent = await sendEmail({
            to: recipient.email,
            subject: campaign.subject,
            html,
            text: `${campaign.body}${unsubscribe ? `\n\n${unsubscribe}` : ""}`,
            headers: newsletterUnsubscribeHeaders(recipient.signup_id),
          });
          await db.from("admin_email_campaign_recipients").update({
            status: sent.success ? "sent" : "failed",
            sent_at: sent.success ? new Date().toISOString() : null,
            last_error: sent.success ? null : (sent.error ?? "Send failed").slice(0, 250),
          }).eq("campaign_id", campaignId).eq("signup_id", recipient.signup_id);
        }
        return recipients.length;
      });
      if (processed === 0) break;
    }

    const { count: failed } = await admin.from("admin_email_campaign_recipients")
      .select("signup_id", { count: "exact", head: true }).eq("campaign_id", campaignId).in("status", ["failed", "processing"]);
    await admin.from("admin_email_campaigns").update({
      status: failed ? "partial" : "completed", completed_at: new Date().toISOString(),
    }).eq("id", campaignId);
    return { campaignId, failed: failed ?? 0 };
  }
);
