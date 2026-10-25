import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email/client";
import {
  passwordResetEmail,
  therapistWelcomeEmail,
  verificationCodeEmail,
} from "@/lib/email/auth-templates";
import { managedCopyFor } from "@/lib/email/managed-lifecycle";
import { publicSiteUrl } from "@/lib/site-url";
import type { Locale } from "@/i18n/request";

/**
 * Account emails — the sign-up verification code and the password-reset link
 * (client request, 2026-09: codes landing in spam or never arriving, and
 * "sent from Supabase" rather than from Heali).
 *
 * They used to be sent by Supabase's built-in mailer, which has a tiny hourly
 * quota the project kept hitting, and which sends from Supabase's own address.
 * Now Supabase only *generates* the code or link (`auth.admin.generateLink`
 * sends nothing), and Heali mails it through Resend with its own templates,
 * sender and language — the same path as every other Heali email.
 *
 * Verification is unchanged: the code is checked with `verifyOtp({ type:
 * "email" })`, which both signs the user in and marks the address confirmed,
 * and the reset link lands on /auth/confirm like before.
 */

/**
 * Whether account emails go through Resend.
 *
 * `AUTH_EMAIL_PROVIDER=resend|supabase` decides it outright. Without it,
 * Resend is used once a real sender is configured. Resend's sandbox address
 * (`…@resend.dev`) only delivers to the Resend account's own inbox, so while
 * RESEND_FROM is still that, Supabase keeps sending — switching early would
 * stop verification codes from reaching anyone else at all.
 */
export function authEmailsViaResend(): boolean {
  const explicit = process.env.AUTH_EMAIL_PROVIDER;
  if (explicit) return explicit === "resend";
  const from = process.env.RESEND_FROM ?? "";
  return Boolean(process.env.RESEND_API_KEY) && from !== "" && !from.includes("@resend.dev");
}

export interface CodeSendResult {
  success: boolean;
  /** The address is already confirmed — there is nothing to verify. */
  alreadyVerified?: boolean;
}

/** The sign-up mail through Supabase's own mailer (its "Confirm signup" template). */
async function sendViaSupabase(email: string): Promise<CodeSendResult> {
  const supabase = await createClient();
  const { error } = await supabase.auth.resend({ type: "signup", email });
  if (error) console.error("[auth-email] supabase resend failed:", error.message);
  return { success: !error };
}

/** Email a sign-up verification code to an existing, unconfirmed account. */
export async function sendVerificationCode(email: string, locale: Locale): Promise<CodeSendResult> {
  if (!authEmailsViaResend()) return sendViaSupabase(email);

  const admin = createAdminClient();
  // A magic-link code for an unconfirmed user: verifying it confirms the
  // address and signs them in, exactly like the old sign-up code.
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data.properties?.email_otp) {
    console.error("[auth-email] generating a code failed:", error?.message);
    return { success: false };
  }
  // A confirmed account would get a working log-in code here, which isn't
  // what "verify your email" should hand out.
  if (data.user?.email_confirmed_at) return { success: false, alreadyVerified: true };

  // Admin-edited subject and opening line, when set — client notes 2026-10-25.
  const copy = await managedCopyFor("auth_verification_code", locale);
  const template = verificationCodeEmail({ code: data.properties.email_otp, locale, copy });
  const sent = await sendEmail({ to: email, ...template });
  if (sent.success) return { success: true };

  // Client notes 2026-10-04 ("no registration email arrived"): Resend refused
  // — typically a sender domain that isn't verified there, or a used-up quota.
  // Rather than leave the account with no way to verify, fall back to
  // Supabase's mailer, which issues its own code (or link, depending on its
  // "Confirm signup" template) — the one above was never delivered anyway.
  console.error("[auth-email] verification code not sent through Resend, trying Supabase:", sent.error);
  return sendViaSupabase(email);
}

/** A one-time link that signs the user in and opens the choose-a-password page. */
async function passwordLink(email: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  if (error || !data.properties?.hashed_token) {
    // 404 for an address with no account — deliberately silent.
    if (error?.status !== 404) console.error("[auth-email] generating a password link failed:", error?.message);
    return null;
  }
  return (
    `${publicSiteUrl()}/auth/confirm?token_hash=${encodeURIComponent(data.properties.hashed_token)}` +
    `&type=recovery&next=${encodeURIComponent("/auth/reset-password")}`
  );
}

/**
 * Email a password-reset link. Always "succeeds" for an unknown address, so
 * the form can't be used to find out who has an account.
 */
export async function sendPasswordResetEmail(email: string, locale: Locale): Promise<void> {
  if (!authEmailsViaResend()) {
    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${publicSiteUrl()}/auth/reset-password`,
    });
    if (error) console.error("[auth-email] supabase reset failed:", error.message);
    return;
  }

  const link = await passwordLink(email);
  if (!link) return;
  const copy = await managedCopyFor("auth_password_reset", locale);
  const template = passwordResetEmail({ link, locale, copy });
  await sendEmail({ to: email, ...template });
}

/**
 * The welcome email for a therapist the Heali team added in bulk (Excel
 * import): a set-password link framed as a first sign-in, plus a link that
 * never expires — the forgot-password page with their address filled in —
 * for when the first one has timed out.
 *
 * Returns whether it went out, so the import can flag the ones that didn't
 * (a full daily sending quota, say).
 */
export async function sendTherapistWelcomeEmail(
  email: string,
  name: string,
  locale: Locale
): Promise<boolean> {
  // Supabase's own mailer only has its reset template — better that than nothing.
  if (!authEmailsViaResend()) {
    await sendPasswordResetEmail(email, locale);
    return true;
  }

  const link = await passwordLink(email);
  if (!link) return false;
  const renewUrl = `${publicSiteUrl()}/forgot-password?email=${encodeURIComponent(email)}`;
  const copy = await managedCopyFor("therapist_invite", locale);
  const template = therapistWelcomeEmail({ name, email, link, renewUrl, locale, copy });
  const sent = await sendEmail({ to: email, ...template });
  return sent.success;
}
