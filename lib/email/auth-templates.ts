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

/**
 * Admin-edited wording — client notes 2026-10-25 (lib/email/managed-lifecycle.ts).
 * `introduction` replaces the email's opening line and `subject` its subject;
 * blank keeps the shipped wording. The code, link and buttons never change.
 */
export interface EditableCopy {
  subject?: string;
  introduction?: string;
}

function editedSubject(copy: EditableCopy | null | undefined, fallback: string): string {
  return copy?.subject?.trim() || fallback;
}

function editedIntro(copy: EditableCopy | null | undefined): string | null {
  return copy?.introduction?.trim() || null;
}

/** Admin text as an email paragraph: escaped, line breaks kept. */
function introHtml(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, "<br>");
}

function wrap(locale: Locale, body: string): string {
  return `
    <div dir="${emailDirection(locale)}" style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1a1a1a;line-height:1.5;">
      ${BRAND}
      ${body}
      <p style="color:#9f9f9f;margin-top:32px;">${locale === "en" ? "The Heali team" : "צוות Heali"}</p>
    </div>
  `;
}

export function verificationCodeEmail(params: { code: string; locale: Locale; copy?: EditableCopy | null }) {
  const he = params.locale !== "en";
  const code = params.code;
  const intro = editedIntro(params.copy);
  return {
    // An edited subject may place the code with {code}; without it the code
    // still sits in the body, so leaving it out is allowed.
    subject: editedSubject(
      params.copy,
      he ? `${code} — קוד האימות שלך ב-Heali` : `${code} — your Heali verification code`
    ).replace(/\{code\}/g, code),
    html: wrap(
      params.locale,
      `
      <h1 style="font-size:20px;margin:0 0 12px;">${he ? "קוד האימות שלך" : "Your verification code"}</h1>
      <p style="margin:0;">${
        intro
          ? introHtml(intro)
          : he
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
    text: intro
      ? `${intro}\n\n${code}\n\n${he ? "צוות Heali" : "The Heali team"}`
      : he
      ? `קוד האימות שלך ב-Heali: ${code}\n\nהזינו אותו במסך האימות כדי להשלים את ההרשמה. אם לא נרשמתם ל-Heali, אפשר להתעלם מהמייל.\n\nצוות Heali`
      : `Your Heali verification code: ${code}\n\nEnter it on the verification screen to finish signing up. If you didn't sign up for Heali, you can ignore this email.\n\nThe Heali team`,
  };
}

export function passwordResetEmail(params: { link: string; locale: Locale; copy?: EditableCopy | null }) {
  const he = params.locale !== "en";
  const intro = editedIntro(params.copy);
  return {
    subject: editedSubject(params.copy, he ? "איפוס הסיסמה שלך ב-Heali" : "Reset your Heali password"),
    html: wrap(
      params.locale,
      `
      <h1 style="font-size:20px;margin:0 0 12px;">${he ? "איפוס סיסמה" : "Reset your password"}</h1>
      <p style="margin:0;">${
        intro
          ? introHtml(intro)
          : he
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
    text: intro
      ? `${intro}\n\n${he ? "לבחירת סיסמה חדשה" : "Choose a new password"}: ${params.link}\n\n${he ? "צוות Heali" : "The Heali team"}`
      : he
      ? `קיבלנו בקשה לאפס את הסיסמה לחשבון שלך ב-Heali.\n\nלבחירת סיסמה חדשה: ${params.link}\n\nאם לא ביקשתם לאפס סיסמה, אפשר להתעלם מהמייל.\n\nצוות Heali`
      : `We received a request to reset your Heali password.\n\nChoose a new password: ${params.link}\n\nIf you didn't ask for this, ignore this email.\n\nThe Heali team`,
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The first email a therapist gets when the Heali team adds them in bulk
 * (Excel import). It reads as an invitation, not a reset: their profile
 * exists, here is how to get in. The set-password button works for a limited
 * time, so it also carries a link that never expires — the forgot-password
 * page with their address filled in.
 */
export function therapistWelcomeEmail(params: {
  name: string;
  email: string;
  link: string;
  renewUrl: string;
  locale: Locale;
  copy?: EditableCopy | null;
}) {
  const he = params.locale !== "en";
  const name = escapeHtml(params.name);
  const email = escapeHtml(params.email);
  const intro = editedIntro(params.copy);
  return {
    subject: editedSubject(
      params.copy,
      he ? "ברוכים הבאים ל-Heali — הפרופיל שלך מוכן" : "Welcome to Heali — your profile is ready"
    ),
    html: wrap(
      params.locale,
      `
      <h1 style="font-size:20px;margin:0 0 12px;">${he ? `שלום ${name}, ברוכים הבאים ל-Heali` : `Hi ${name}, welcome to Heali`}</h1>
      <p style="margin:0;">${
        intro
          ? introHtml(intro)
          : he
            ? "צוות Heali פתח עבורך פרופיל מטפל באתר החדש. כדי להיכנס, בחרו סיסמה:"
            : "The Heali team has set up your therapist profile on the new site. To sign in, choose a password:"
      }</p>
      <p style="margin:24px 0;">
        <a href="${params.link}" style="display:inline-block;padding:12px 24px;background:#21544E;color:#ffffff;border-radius:8px;text-decoration:none;font-weight:bold;">${
          he ? "בחירת סיסמה" : "Choose your password"
        }</a>
      </p>
      <p style="margin:0 0 12px;">${he ? "כתובת המייל לכניסה:" : "Your sign-in email:"} <strong dir="ltr">${email}</strong></p>
      <p style="margin:0 0 12px;">${
        he
          ? "אחרי הכניסה כדאי לעבור על הפרופיל: תמונה, תיאור, זמינות ומחירים."
          : "Once you're in, take a look at your profile: photo, description, availability and prices."
      }</p>
      <p style="color:#666;margin:0;">${
        he
          ? `הכפתור תקף לזמן מוגבל. אם פג תוקפו, <a href="${params.renewUrl}" style="color:#21544E;">לחצו כאן לקבלת קישור חדש</a>.`
          : `The button works for a limited time. If it has expired, <a href="${params.renewUrl}" style="color:#21544E;">get a new link here</a>.`
      }</p>
    `
    ),
    text: intro
      ? he
        ? `שלום ${params.name},\n\n${intro}\nלבחירת סיסמה: ${params.link}\n\nכתובת המייל לכניסה: ${params.email}\n\nהקישור תקף לזמן מוגבל. אם פג תוקפו, לקישור חדש: ${params.renewUrl}\n\nצוות Heali`
        : `Hi ${params.name},\n\n${intro}\nChoose your password: ${params.link}\n\nYour sign-in email: ${params.email}\n\nThe link works for a limited time. If it has expired, get a new one: ${params.renewUrl}\n\nThe Heali team`
      : he
      ? `שלום ${params.name}, ברוכים הבאים ל-Heali!\n\nצוות Heali פתח עבורך פרופיל מטפל באתר החדש.\nלבחירת סיסמה: ${params.link}\n\nכתובת המייל לכניסה: ${params.email}\n\nהקישור תקף לזמן מוגבל. אם פג תוקפו, לקישור חדש: ${params.renewUrl}\n\nצוות Heali`
      : `Hi ${params.name}, welcome to Heali!\n\nThe Heali team has set up your therapist profile on the new site.\nChoose your password: ${params.link}\n\nYour sign-in email: ${params.email}\n\nThe link works for a limited time. If it has expired, get a new one: ${params.renewUrl}\n\nThe Heali team`,
  };
}
