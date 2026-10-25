/**
 * Order confirmations for package purchases and gifts — client notes
 * 2026-10-04: "we bought packages and got no order confirmation with a number".
 *
 * Same conventions as the other templates: the recipient's `locale` is
 * resolved by the caller from their stored preference (email can't read the
 * UI's cookie) and falls back to Hebrew, the wrapper's direction follows the
 * language, and every value a person typed or an admin named — package names,
 * recipient names, coverage — is HTML-escaped before it goes into the markup.
 * Each template has a plain-text part, which helps keep mail out of spam.
 */

import { emailDirection, type Locale } from "@/lib/email/locale";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function shell(locale: Locale, body: string): string {
  const he = locale !== "en";
  return `
      <div dir="${emailDirection(locale)}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color:#1a1a1a; line-height:1.5;">
        ${body}
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `;
}

function button(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${escapeHtml(label)}</a>`;
}

function shekels(amount: number, locale: Locale): string {
  return `₪${amount.toLocaleString(locale === "en" ? "en-GB" : "he-IL", { maximumFractionDigits: 2 })}`;
}

function sessionsText(count: number, he: boolean): string {
  if (he) return count === 1 ? "טיפול אחד" : `${count} טיפולים`;
  return `${count} session${count === 1 ? "" : "s"}`;
}

/** One summary table row: label on the reading side, value beside it. */
function row(label: string, value: string, ltrValue = false): string {
  return `<tr>
          <td style="padding:6px 0;color:#666;white-space:nowrap;vertical-align:top;">${escapeHtml(label)}</td>
          <td style="padding:6px 12px;font-weight:bold;"${ltrValue ? ' dir="ltr"' : ""}>${escapeHtml(value)}</td>
        </tr>`;
}

function table(rows: string[]): string {
  return `<table role="presentation" style="border-collapse:collapse;margin:16px 0;background:#F4F7F7;border-radius:12px;padding:12px;width:100%;">${rows.join("")}</table>`;
}

/** Plain-text twin of a summary table. */
function textRows(rows: [string, string][]): string {
  return rows.map(([label, value]) => `${label}: ${value}`).join("\n");
}

/** A package bought for oneself — the order number, what it covers and how to use it. */
export function packageOrderConfirmationEmail(params: {
  name: string;
  orderNumber: string;
  packageName: string;
  sessions: number;
  pricePerSession: number;
  total: number;
  /** Treatment types or specialties it can be booked for, in `locale`; empty = every treatment. */
  coverage: string[];
  /** "מימוש טיפול" — the therapists this package can be used with. */
  redeemLink: string;
  walletLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const summary: [string, string, boolean?][] = [
    [he ? "מספר הזמנה" : "Order number", params.orderNumber, true],
    [he ? "חבילה" : "Package", params.packageName],
    [he ? "מספר טיפולים" : "Sessions", sessionsText(params.sessions, he)],
    [he ? "מחיר לטיפול" : "Price per session", shekels(params.pricePerSession, locale)],
    [he ? "סה״כ" : "Total", shekels(params.total, locale)],
    [
      he ? "ניתן לממש ב" : "Can be used for",
      params.coverage.length > 0
        ? params.coverage.join(", ")
        : he
          ? "כל הטיפולים במודל החבילות"
          : "Every treatment in the packages model",
    ],
  ];
  const greeting = params.name
    ? he
      ? `שלום ${params.name},`
      : `Hi ${params.name},`
    : he
      ? "שלום,"
      : "Hi,";
  const intro = he
    ? "תודה על הרכישה! החבילה כבר בארנק שלך ואפשר להתחיל לקבוע טיפולים."
    : "Thank you for your purchase! The package is already in your wallet and you can start booking sessions.";

  return {
    subject: he
      ? `אישור הזמנה ${params.orderNumber} — ${params.packageName}`
      : `Order confirmation ${params.orderNumber} — ${params.packageName}`,
    html: shell(
      locale,
      `
        <h1 style="color: #21544E;">${he ? "ההזמנה התקבלה" : "Your order is confirmed"}</h1>
        <p>${escapeHtml(greeting)}</p>
        <p>${escapeHtml(intro)}</p>
        ${table(summary.map(([label, value, ltr]) => row(label, value, ltr)))}
        ${button(params.redeemLink, he ? "מימוש טיפול" : "Book a session")}
        <p style="margin-top:12px;"><a href="${escapeHtml(params.walletLink)}" style="color:#21544E;">${
          he ? "לארנק שלי" : "Go to my wallet"
        }</a></p>
        <p style="color:#666;font-size:13px;margin-top:16px;">${
          he
            ? "יש לשמור את מספר ההזמנה לכל פנייה בנושא החבילה."
            : "Please keep the order number for any question about this package."
        }</p>
      `
    ),
    text: [
      greeting,
      "",
      intro,
      "",
      textRows(summary.map(([label, value]) => [label, value])),
      "",
      `${he ? "מימוש טיפול" : "Book a session"}: ${params.redeemLink}`,
      `${he ? "הארנק שלי" : "My wallet"}: ${params.walletLink}`,
      "",
      he ? "צוות Heali" : "The Heali team",
    ].join("\n"),
  };
}

/** A package bought as a gift — sent to the buyer, with when and how it reaches the recipient. */
export function giftOrderConfirmationEmail(params: {
  buyerName: string;
  orderNumber: string;
  packageName: string;
  sessions: number;
  total: number;
  recipientName: string;
  deliveryMethod: "email" | "sms";
  recipientContact: string;
  /** YYYY-MM-DD when scheduled; null when it went out now. */
  sendOn: string | null;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const when = params.sendOn
    ? new Date(`${params.sendOn}T12:00:00Z`).toLocaleDateString(he ? "he-IL" : "en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;
  const delivery =
    params.deliveryMethod === "email"
      ? he
        ? `במייל ל-${params.recipientContact}`
        : `By email to ${params.recipientContact}`
      : he
        ? `ב-SMS ל-${params.recipientContact}`
        : `By SMS to ${params.recipientContact}`;
  const summary: [string, string, boolean?][] = [
    [he ? "מספר הזמנה" : "Order number", params.orderNumber, true],
    [he ? "חבילה" : "Package", params.packageName],
    [he ? "מספר טיפולים" : "Sessions", sessionsText(params.sessions, he)],
    [he ? "סה״כ" : "Total", shekels(params.total, locale)],
    [he ? "למי" : "For", params.recipientName],
    [he ? "משלוח" : "Delivery", delivery],
    [he ? "מועד שליחה" : "Delivery date", when ?? (he ? "נשלחה עכשיו" : "Sent now")],
  ];
  const greeting = params.buyerName
    ? he
      ? `שלום ${params.buyerName},`
      : `Hi ${params.buyerName},`
    : he
      ? "שלום,"
      : "Hi,";
  const intro = when
    ? he
      ? `תודה! המתנה ל${params.recipientName} תישלח ב-${when}.`
      : `Thank you! Your gift to ${params.recipientName} will be sent on ${when}.`
    : he
      ? `תודה! המתנה נשלחה ל${params.recipientName}.`
      : `Thank you! Your gift has been sent to ${params.recipientName}.`;

  return {
    subject: he
      ? `אישור הזמנת מתנה ${params.orderNumber} — ${params.packageName}`
      : `Gift order confirmation ${params.orderNumber} — ${params.packageName}`,
    html: shell(
      locale,
      `
        <h1 style="color: #21544E;">${he ? "הזמנת המתנה התקבלה 🎁" : "Your gift order is confirmed 🎁"}</h1>
        <p>${escapeHtml(greeting)}</p>
        <p>${escapeHtml(intro)}</p>
        ${table(summary.map(([label, value, ltr]) => row(label, value, ltr)))}
        <p style="color:#666;font-size:13px;margin-top:16px;">${
          he
            ? "יש לשמור את מספר ההזמנה לכל פנייה בנושא המתנה."
            : "Please keep the order number for any question about this gift."
        }</p>
      `
    ),
    text: [
      greeting,
      "",
      intro,
      "",
      textRows(summary.map(([label, value]) => [label, value])),
      "",
      he ? "צוות Heali" : "The Heali team",
    ].join("\n"),
  };
}

/**
 * "Your registration is complete" — sent once, when the address is verified
 * (or a Google sign-up finishes its details). Client notes 2026-10-04: "we
 * registered and no registration email arrived" — the only mail was the code,
 * and a Google sign-up got nothing at all.
 */
export function accountWelcomeEmail(params: {
  name: string;
  kind: "patient" | "practitioner";
  /** Where to go next — discovery for a patient, onboarding for a therapist. */
  link: string;
  locale?: Locale;
  /**
   * Admin-edited wording — client notes 2026-10-25 (lib/email/managed-lifecycle.ts):
   * `introduction` replaces the body paragraph, `subject` the subject; blank
   * keeps the wording below. The greeting and the button stay.
   */
  copy?: { subject?: string; introduction?: string } | null;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const therapist = params.kind === "practitioner";
  const greeting = params.name
    ? he
      ? `שלום ${params.name},`
      : `Hi ${params.name},`
    : he
      ? "שלום,"
      : "Hi,";
  const editedBody = params.copy?.introduction?.trim();
  const editedSubject = params.copy?.subject?.trim();
  const body = editedBody
    ? editedBody
    : therapist
    ? he
      ? "ההרשמה שלך כמטפל/ת ב-Heali התקבלה. השלב הבא: להשלים את הפרופיל ולהעלות את המסמכים, כדי שנוכל לבדוק ולאשר אותו."
      : "Your therapist registration with Heali has been received. Next, complete your profile and upload your documents so we can review and approve it."
    : he
      ? "ההרשמה שלך ל-Heali הושלמה והחשבון מוכן. אפשר למצוא מטפל/ת שמתאים/ה לך, לקבוע טיפול ולרכוש חבילות טיפולים."
      : "Your Heali registration is complete and your account is ready. You can find the right therapist, book a session and buy treatment packages.";
  const cta = therapist
    ? he
      ? "להשלמת הפרופיל"
      : "Complete my profile"
    : he
      ? "למציאת מטפל/ת"
      : "Find a therapist";

  return {
    subject: editedSubject
      ? editedSubject
      : therapist
      ? he
        ? "ברוכים הבאים ל-Heali — ההרשמה שלך התקבלה"
        : "Welcome to Heali — your registration was received"
      : he
        ? "ברוכים הבאים ל-Heali — ההרשמה הושלמה"
        : "Welcome to Heali — your registration is complete",
    html: shell(
      locale,
      `
        <h1 style="color: #21544E;">${he ? "ברוכים הבאים ל-Heali" : "Welcome to Heali"}</h1>
        <p>${escapeHtml(greeting)}</p>
        <p>${escapeHtml(body).replace(/\r?\n/g, "<br>")}</p>
        ${button(params.link, cta)}
      `
    ),
    text: [greeting, "", body, "", `${cta}: ${params.link}`, "", he ? "צוות Heali" : "The Heali team"].join(
      "\n"
    ),
  };
}
