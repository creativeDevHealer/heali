/**
 * Account emails — the verification code and the password-reset link.
 *
 * These replace Supabase's built-in auth mailer (client request, 2026-09:
 * "send from a branded Heali sender, not Supabase"). They go out through
 * Resend like every other Heali email; see lib/auth/auth-email.ts.
 *
 * Each returns html plus a plain-text part. A text alternative is one of the
 * cheap things that keeps transactional mail out of spam folders.
 */

import { emailDirection } from "@/lib/email/locale";
import type { Locale } from "@/i18n/request";

const BRAND = `<p style="font-size:22px;font-weight:bold;color:#21544E;margin:0 0 24px;">Heali</p>`;

function wrap(locale: Locale, body: string): string {
  return `
    <div dir="${emailDirection(locale)}" style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1a1a1a;line-height:1.5;">
      ${BRAND}
      ${body}
      <p style="color:#9f9f9f;margin-top:32px;">${locale === "en" ? "The Heali team" : "צוות Heali"}</p>
    </div>
  `;
}

export function verificationCodeEmail(params: { code: string; locale: Locale }) {
  const he = params.locale !== "en";
  const code = params.code;
  return {
    subject: he ? `${code} — קוד האימות שלך ב-Heali` : `${code} — your Heali verification code`,
    html: wrap(
      params.locale,
      `
      <h1 style="font-size:20px;margin:0 0 12px;">${he ? "קוד האימות שלך" : "Your verification code"}</h1>
      <p style="margin:0;">${
        he
          ? "הזינו את הקוד הבא במסך האימות כדי להשלים את ההרשמה:"
          : "Enter this code on the verification screen to finish signing up:"
      }</p>
      <p dir="ltr" style="font-size:32px;font-weight:bold;letter-spacing:8px;text-align:center;background:#F4F7F7;border-radius:12px;padding:16px;margin:24px 0;">${code}</p>
      <p style="color:#666;margin:0;">${
        he
          ? "הקוד תקף לזמן מוגבל. אם לא נרשמתם ל-Heali, אפשר פשוט להתעלם מהמייל הזה."
          : "The code is valid for a limited time. If you didn't sign up for Heali, you can safely ignore this email."
      }</p>
    `
    ),
    text: he
      ? `קוד האימות שלך ב-Heali: ${code}\n\nהזינו אותו במסך האימות כדי להשלים את ההרשמה. אם לא נרשמתם ל-Heali, אפשר להתעלם מהמייל.\n\nצוות Heali`
      : `Your Heali verification code: ${code}\n\nEnter it on the verification screen to finish signing up. If you didn't sign up for Heali, you can ignore this email.\n\nThe Heali team`,
  };
}

export function passwordResetEmail(params: { link: string; locale: Locale }) {
  const he = params.locale !== "en";
  return {
    subject: he ? "איפוס הסיסמה שלך ב-Heali" : "Reset your Heali password",
    html: wrap(
      params.locale,
      `
      <h1 style="font-size:20px;margin:0 0 12px;">${he ? "איפוס סיסמה" : "Reset your password"}</h1>
      <p style="margin:0;">${
        he
          ? "קיבלנו בקשה לאפס את הסיסמה לחשבון שלך. לחצו על הכפתור כדי לבחור סיסמה חדשה:"
          : "We received a request to reset the password for your account. Use the button below to choose a new one:"
      }</p>
      <p style="margin:24px 0;">
        <a href="${params.link}" style="display:inline-block;padding:12px 24px;background:#21544E;color:#ffffff;border-radius:8px;text-decoration:none;font-weight:bold;">${
          he ? "בחירת סיסמה חדשה" : "Choose a new password"
        }</a>
      </p>
      <p style="color:#666;margin:0;">${
        he
          ? "הקישור תקף לזמן מוגבל ולשימוש אחד. אם לא ביקשתם לאפס סיסמה, אפשר להתעלם מהמייל — הסיסמה לא תשתנה."
          : "The link works once and for a limited time. If you didn't ask to reset your password, ignore this email and nothing will change."
      }</p>
      <p dir="ltr" style="color:#9f9f9f;font-size:12px;word-break:break-all;margin-top:16px;">${params.link}</p>
    `
    ),
    text: he
      ? `קיבלנו בקשה לאפס את הסיסמה לחשבון שלך ב-Heali.\n\nלבחירת סיסמה חדשה: ${params.link}\n\nאם לא ביקשתם לאפס סיסמה, אפשר להתעלם מהמייל.\n\nצוות Heali`
      : `We received a request to reset your Heali password.\n\nChoose a new password: ${params.link}\n\nIf you didn't ask for this, ignore this email.\n\nThe Heali team`,
  };
}
