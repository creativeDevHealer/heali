import { Resend } from "resend";

const FROM = process.env.RESEND_FROM ?? "Heali <noreply@heali.app>";

/**
 * Client notes 2026-10-04 ("no registration email arrived, no order
 * confirmation"): a send that never happened used to report success when the
 * API key was missing, and failures were logged without the sender — the one
 * detail that tells a domain that isn't verified in Resend (403, "domain is not
 * verified") or the `…@resend.dev` sandbox sender (delivers only to the Resend
 * account's own inbox) apart from a bad recipient. Both now show in the logs,
 * and callers that care (the verification code) hear about the failure.
 */
export async function sendEmail(params: {
  to: string;
  subject: string;
  html: string;
  /** Plain-text alternative. Optional, but it helps keep mail out of spam. */
  text?: string;
  replyTo?: string;
  /** Extra headers — the marketing emails' List-Unsubscribe (lib/email/marketing.ts). */
  headers?: Record<string, string>;
}): Promise<{ success: boolean; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error("[email] RESEND_API_KEY not set — NOT sent:", params.subject, "→", params.to);
    return { success: false, error: "Email is not configured" };
  }

  try {
    const resend = new Resend(apiKey);
    const { error } = await resend.emails.send({
      from: FROM,
      to: params.to,
      subject: params.subject,
      html: params.html,
      ...(params.text ? { text: params.text } : {}),
      ...(params.replyTo ? { replyTo: params.replyTo } : {}),
      ...(params.headers ? { headers: params.headers } : {}),
    });
    if (error) {
      console.error("[email] send failed", { from: FROM, subject: params.subject, error });
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err) {
    console.error("[email] send threw", { from: FROM, subject: params.subject }, err);
    return { success: false, error: "Email send failed" };
  }
}
