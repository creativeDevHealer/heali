/**
 * Package emails, 2026-10 — family members (Terms §8.5) and package
 * cancellation and refund (Terms §8.6, §9).
 *
 * Same conventions as `lib/email/templates.ts`: every template takes the
 * recipient's `locale` (resolved by the caller from their stored preference —
 * email can't read the UI's cookie) and falls back to Hebrew, and the wrapper's
 * direction follows the language.
 *
 * Names, package names and admin notes are typed by people, so every one of
 * them is HTML-escaped before it goes into the markup.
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
      <div dir="${emailDirection(locale)}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        ${body}
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `;
}

function button(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${label}</a>`;
}

function shekels(amount: number, locale: Locale): string {
  return `₪${amount.toLocaleString(locale === "en" ? "en-GB" : "he-IL", { maximumFractionDigits: 2 })}`;
}

/**
 * Terms §8.5 — the holder authorised this person to use their package. They
 * may not have an account yet, so the mail says which address to sign in with.
 */
export function packageFamilyInviteEmail(params: {
  memberName: string;
  holderName: string;
  packageName: string;
  memberEmail: string;
  walletLink: string;
  registerLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const member = escapeHtml(params.memberName);
  const holder = escapeHtml(params.holderName || (he ? "בן/בת משפחה" : "A family member"));
  const pkg = escapeHtml(params.packageName);
  const email = escapeHtml(params.memberEmail);
  return {
    subject: he
      ? `${params.holderName || "בן/בת משפחה"} שיתף/ה איתך חבילת טיפולים ב-Heali`
      : `${params.holderName || "A family member"} shared a treatment package with you on Heali`,
    html: shell(
      locale,
      `
        <h1 style="color: #21544E;">${he ? "שיתפו איתך חבילת טיפולים" : "A treatment package was shared with you"}</h1>
        <p>${he ? `שלום ${member},` : `Hi ${member},`}</p>
        <p>${
          he
            ? `<strong>${holder}</strong> הוסיף/ה אותך כבן/בת משפחה בחבילת <strong>${pkg}</strong>. אפשר לקבוע טיפולים מהחבילה — כל טיפול יורד מיתרת החבילה.`
            : `<strong>${holder}</strong> added you as a family member on their <strong>${pkg}</strong> package. You can book sessions with it — each one comes out of the package's balance.`
        }</p>
        <p>${
          he
            ? `החבילה תופיע בארנק שלך כשתתחבר/י עם הכתובת <strong dir="ltr">${email}</strong>. אין לך חשבון? אפשר להירשם עם הכתובת הזו.`
            : `It appears in your wallet when you sign in with <strong dir="ltr">${email}</strong>. No account yet? Sign up with this address.`
        }</p>
        ${button(params.walletLink, he ? "לארנק שלי" : "Go to my wallet")}
        <p style="margin-top:12px;"><a href="${escapeHtml(params.registerLink)}" style="color:#21544E;">${
          he ? "הרשמה ל-Heali" : "Create a Heali account"
        }</a></p>
      `
    ),
  };
}

/** Terms §9 — a cancellation is waiting for the team's decision. */
export function packageCancellationRequestedAdminEmail(params: {
  requesterName: string;
  packageName: string;
  refundAmount: number;
  link: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const requester = escapeHtml(params.requesterName || (he ? "מטופל/ת" : "A patient"));
  const pkg = escapeHtml(params.packageName);
  return {
    subject: he ? "בקשה חדשה לביטול חבילה" : "New package cancellation request",
    html: shell(
      locale,
      `
        <h1 style="color: #21544E;">${he ? "בקשה לביטול חבילה" : "Package cancellation request"}</h1>
        <p>${
          he
            ? `<strong>${requester}</strong> ביקש/ה לבטל את חבילת <strong>${pkg}</strong>. החזר מחושב: <strong>${shekels(params.refundAmount, locale)}</strong>.`
            : `<strong>${requester}</strong> asked to cancel the <strong>${pkg}</strong> package. Calculated refund: <strong>${shekels(params.refundAmount, locale)}</strong>.`
        }</p>
        ${button(params.link, he ? "לבקשות ההחזר" : "Open refund requests")}
      `
    ),
  };
}

/**
 * Terms §8.6 — the cancellation was approved. Each person involved reads it
 * from their side: the one who asked, the one who paid (the refund goes to
 * them), and a gift's recipient whose package the buyer cancelled.
 */
export function packageCancellationApprovedEmail(params: {
  name: string;
  packageName: string;
  refundAmount: number;
  /** "card" — refunded to the card automatically; "manual" — the team refunds it. */
  method: "card" | "manual";
  /** Whether this person receives the money. */
  isPayer: boolean;
  /** A gift recipient who didn't ask for it — the buyer cancelled their package. */
  canceledByBuyer?: boolean;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const name = escapeHtml(params.name);
  const pkg = escapeHtml(params.packageName);
  const amount = shekels(params.refundAmount, locale);

  const opening = params.canceledByBuyer
    ? he
      ? `חבילת <strong>${pkg}</strong> שקיבלת במתנה בוטלה לבקשת הרוכש/ת. הטיפולים שנותרו בה אינם זמינים עוד.`
      : `The <strong>${pkg}</strong> package you received as a gift was cancelled at the buyer's request. Its remaining sessions are no longer available.`
    : he
      ? `בקשתך לביטול חבילת <strong>${pkg}</strong> אושרה, והחבילה בוטלה.`
      : `The <strong>${pkg}</strong> package has been cancelled as requested.`;

  const refundLine = (() => {
    // Sessions used since the request can leave nothing to return.
    if (params.refundAmount <= 0) {
      return he
        ? "לאחר ניכוי הטיפולים שנוצלו לא נותר סכום להחזר."
        : "After deducting the sessions already used, there is nothing left to refund.";
    }
    if (!params.isPayer) {
      return he
        ? `ההחזר, ${amount}, יועבר לאמצעי התשלום של מי שרכש את החבילה.`
        : `The refund, ${amount}, goes back to the payment method of whoever bought the package.`;
    }
    if (params.method === "card") {
      return he
        ? `סכום של <strong>${amount}</strong> יוחזר לכרטיס שבו שולמה החבילה תוך 3–5 ימי עסקים.`
        : `<strong>${amount}</strong> will be refunded to the card the package was paid with within 3–5 business days.`;
    }
    return he
      ? `סכום של <strong>${amount}</strong> יוחזר לאמצעי התשלום המקורי על ידי צוות Heali בימים הקרובים.`
      : `<strong>${amount}</strong> will be refunded to the original payment method by the Heali team in the coming days.`;
  })();

  return {
    subject: he ? `ביטול חבילה — ${params.packageName}` : `Package cancelled — ${params.packageName}`,
    html: shell(
      locale,
      `
        <h1 style="color: #21544E;">${he ? "החבילה בוטלה" : "Package cancelled"}</h1>
        <p>${he ? `שלום ${name},` : `Hi ${name},`}</p>
        <p>${opening}</p>
        <p>${refundLine}</p>
      `
    ),
  };
}

/** The team declined a cancellation request. */
export function packageCancellationRejectedEmail(params: {
  name: string;
  packageName: string;
  notes?: string | null;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const name = escapeHtml(params.name);
  const pkg = escapeHtml(params.packageName);
  const notes = params.notes?.trim() ? escapeHtml(params.notes.trim()).replace(/\n/g, "<br />") : "";
  return {
    subject: he ? `בקשת ביטול החבילה — ${params.packageName}` : `Your package cancellation request — ${params.packageName}`,
    html: shell(
      locale,
      `
        <h1 style="color: #21544E;">${he ? "הבקשה לביטול החבילה לא אושרה" : "Cancellation request not approved"}</h1>
        <p>${he ? `שלום ${name},` : `Hi ${name},`}</p>
        <p>${
          he
            ? `בקשתך לביטול חבילת <strong>${pkg}</strong> לא אושרה. החבילה נשארת פעילה בארנק שלך.`
            : `Your request to cancel the <strong>${pkg}</strong> package wasn't approved. The package stays active in your wallet.`
        }</p>
        ${
          notes
            ? `<blockquote style="margin:16px 0;padding:12px 16px;border-inline-start:3px solid #7DE4A8;background:#f4f7f7;">${notes}</blockquote>`
            : ""
        }
        <p>${he ? "לשאלות אפשר לפנות אלינו בוואטסאפ." : "For any questions, reach us on WhatsApp."}</p>
      `
    ),
  };
}
