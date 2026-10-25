import "server-only";

import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { accountWelcomeEmail } from "@/lib/email/account-templates";
import { localeForUser } from "@/lib/email/locale";
import { managedCopyFor } from "@/lib/email/managed-lifecycle";
import { publicSiteUrl } from "@/lib/site-url";
import { emitLifecycleEvent } from "@/lib/inngest/lifecycle-events";

/** automated_email_log kind — at most one welcome per account. */
const WELCOME_KIND = "account_welcome";

/**
 * The "registration complete" email — client notes 2026-10-04: "we registered
 * and no registration email arrived". Until now the only sign-up mail was the
 * verification code, and a Google sign-up received nothing at all.
 *
 * Called when an address is verified and when a Google sign-up finishes its
 * details. Sent once per account (automated_email_log, the same ledger the B2B
 * automations use); best-effort — a failure is logged and never affects the
 * sign-up. Organisation owners get the organisation's own welcome instead, and
 * admins nothing.
 */
async function sendWelcomeEmailOnce(userId: string): Promise<void> {
  try {
    const admin = createAdminClient();
    const [{ data: account }, { data: already, error: logError }, { data: orgMembership }] =
      await Promise.all([
        admin.from("users").select("email, full_name, role").eq("id", userId).maybeSingle(),
        admin
          .from("automated_email_log")
          .select("id")
          .eq("kind", WELCOME_KIND)
          .eq("ref_id", userId)
          .limit(1)
          .maybeSingle(),
        admin.from("org_members").select("id").eq("user_id", userId).eq("is_owner", true).limit(1).maybeSingle(),
      ]);
    // Can't tell whether it already went out — better none than two.
    if (logError) return;
    if (!account?.email || already || orgMembership) return;
    const role = account.role as string;
    if (role !== "patient" && role !== "practitioner") return;

    const base = publicSiteUrl();
    const locale = await localeForUser(userId);
    const template = accountWelcomeEmail({
      name: (account.full_name as string | null) ?? "",
      kind: role,
      link: role === "practitioner" ? `${base}/practitioner-onboarding` : `${base}/discovery`,
      locale,
      // Admin-edited subject and paragraph, per role — client notes 2026-10-25.
      copy: await managedCopyFor(role === "practitioner" ? "account_welcome_practitioner" : "account_welcome_patient", locale),
    });
    const sent = await sendEmail({ to: account.email as string, ...template });
    if (!sent.success) {
      console.error("[sendWelcomeEmailOnce] not sent:", sent.error);
      return;
    }
    await admin.from("automated_email_log").insert({ kind: WELCOME_KIND, ref_id: userId });
  } catch (err) {
    console.error("[sendWelcomeEmailOnce] failed:", err);
  }
}

/**
 * Queues the welcome mail for after the response, so verifying never waits on
 * it — and starts the follow-up two hours later (client notes 2026-10-04,
 * part 3: how to use the package they bought, or how Heali works;
 * lib/inngest/lifecycle-emails.ts). Both registration paths come through here.
 */
export function queueWelcomeEmail(userId: string): void {
  after(() => sendWelcomeEmailOnce(userId));
  after(() => emitLifecycleEvent({ name: "patient/registration.completed", data: { userId } }));
}
