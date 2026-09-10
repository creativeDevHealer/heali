import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email/client";
import { passwordResetEmail, verificationCodeEmail } from "@/lib/email/auth-templates";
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

/** Email a sign-up verification code to an existing, unconfirmed account. */
export async function sendVerificationCode(email: string, locale: Locale): Promise<CodeSendResult> {
  if (!authEmailsViaResend()) {
    const supabase = await createClient();
    const { error } = await supabase.auth.resend({ type: "signup", email });
    if (error) console.error("[auth-email] supabase resend failed:", error.message);
    return { success: !error };
  }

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

  const template = verificationCodeEmail({ code: data.properties.email_otp, locale });
  const sent = await sendEmail({ to: email, ...template });
  return { success: sent.success };
}

/**
 * Email a password-reset link. Always "succeeds" for an unknown address, so
 * the form can't be used to find out who has an account.
 */
export async function sendPasswordResetEmail(email: string, locale: Locale): Promise<void> {
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");

  if (!authEmailsViaResend()) {
    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${siteUrl}/auth/reset-password`,
    });
    if (error) console.error("[auth-email] supabase reset failed:", error.message);
    return;
  }

  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  if (error || !data.properties?.hashed_token) {
    // 404 for an address with no account — deliberately silent.
    if (error?.status !== 404) console.error("[auth-email] generating a reset link failed:", error?.message);
    return;
  }

  const link =
    `${siteUrl}/auth/confirm?token_hash=${encodeURIComponent(data.properties.hashed_token)}` +
    `&type=recovery&next=${encodeURIComponent("/auth/reset-password")}`;
  const template = passwordResetEmail({ link, locale });
  await sendEmail({ to: email, ...template });
}
