/**
 * Patient package gifting emails — patient notes P63 and P64.
 *
 * Language — patient note P3. A gift is addressed to someone who may have no
 * account at all, so there is no request to read a locale cookie from: the
 * caller resolves the recipient's stored preference (`lib/email/locale.ts`) and
 * passes it in. `locale` is optional and falls back to Hebrew, which is both the
 * product default and the right answer for a recipient we know nothing about.
 */

import { emailDirection, type Locale } from "@/lib/email/locale";

/**
 * Names and the personal message are typed by the buyer — a signed-out guest
 * among them — and this mail goes to any address they name, so none of it may
 * reach the markup as HTML (client notes 2026-10-04 email review).
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Wrapper direction follows the language — an English mail laid out RTL reads worse than an untranslated one. */
function shellOpen(locale: Locale) {
  return `<div dir="${emailDirection(locale)}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">`;
}

function signOff(locale: Locale) {
  return `<p style="color:#9f9f9f;margin-top:24px;">${
    locale === "en" ? "The Heali team" : "צוות Heali"
  }</p></div>`;
}

/** P63 — the gift email carrying the one-time claim link. */
export function packageGiftEmail(params: {
  recipientName: string;
  buyerName: string;
  packageName: string;
  sessions: number;
  personalMessage: string;
  claimLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  // An anonymous buyer still needs a grammatical subject in the sentence.
  const buyerPlain = params.buyerName || (he ? "מישהו" : "someone");
  const buyer = escapeHtml(buyerPlain);
  const recipient = escapeHtml(params.recipientName);
  const packageName = escapeHtml(params.packageName);
  const sessionCount = he
    ? `${params.sessions} טיפולים`
    : `${params.sessions} session${params.sessions === 1 ? "" : "s"}`;
  return {
    subject: he
      ? `${buyerPlain} שלח/ה לך חבילת טיפולים ב-Heali`
      : `${buyerPlain} sent you a treatment package on Heali`,
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${
        he ? "קיבלת חבילת טיפולים 🎁" : "You have received a treatment package 🎁"
      }</h1>
      <p>${he ? `שלום ${recipient},` : `Hello ${recipient},`}</p>
      <p>${
        he
          ? `<strong>${buyer}</strong> רכש/ה עבורך חבילת <strong>${packageName}</strong> — ${sessionCount}.`
          : `<strong>${buyer}</strong> bought you the <strong>${packageName}</strong> package — ${sessionCount}.`
      }</p>
      ${
        params.personalMessage
          ? `<blockquote style="margin:16px 0;padding:12px 16px;border-inline-start:3px solid #7DE4A8;background:#f4f7f7;">${escapeHtml(params.personalMessage)}</blockquote>`
          : ""
      }
      <a href="${escapeHtml(params.claimLink)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${
        he ? "קבלת החבילה" : "Claim your package"
      }</a>
      <p style="margin-top:16px;">${
        he
          ? "החבילה תיטען לארנק שלך, ותוכל/י לקבוע טיפול אצל כל מטפל מתאים."
          : "The package will be added to your wallet, and you can book a session with any suitable therapist."
      }</p>
    ${signOff(locale)}`,
  };
}
