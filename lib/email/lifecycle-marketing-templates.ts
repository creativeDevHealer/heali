/**
 * Lifecycle marketing emails — client notes 2026-10-04 (part 3). The client
 * asked for these four and supplied no copy, so the wording is ours: short,
 * warm, one clear button each.
 *
 *   - welcomeFollowUpEmail — two hours after registration: how to use the
 *     package they bought, or how Heali works if they haven't bought one
 *   - firstTreatmentEmail  — the day after their first completed treatment
 *   - packageMidpointEmail — when half of a package's sessions are used
 *   - packageFinishedEmail — after a package's last session
 *
 * Same conventions as lib/email/account-templates.ts: the recipient's `locale`
 * is resolved by the caller from their stored preference and falls back to
 * Hebrew, the wrapper's direction follows the language, every value a person
 * typed or an admin named is HTML-escaped, and each template has a plain-text
 * part. Being marketing, each also ends with an unsubscribe link
 * (lib/email/marketing.ts) when one can be signed.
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

function signOff(he: boolean): string {
  return he ? "צוות Heali" : "The Heali team";
}

/** Why they got it, and the way out — the line every marketing email ends with. */
function footerText(he: boolean): string {
  return he
    ? "קיבלת את המייל הזה כי יש לך חשבון ב-Heali."
    : "You're receiving this because you have a Heali account.";
}

function unsubscribeLabel(he: boolean): string {
  return he ? "להסרה מדיוור" : "Unsubscribe";
}

function shell(locale: Locale, body: string, unsubscribeLink: string | null): string {
  const he = locale !== "en";
  const footer = `<p style="color:#9f9f9f;font-size:12px;margin-top:32px;border-top:1px solid #eeeeee;padding-top:12px;">${escapeHtml(
    footerText(he)
  )}${
    unsubscribeLink
      ? ` <a href="${escapeHtml(unsubscribeLink)}" style="color:#9f9f9f;">${escapeHtml(unsubscribeLabel(he))}</a>`
      : ""
  }</p>`;
  return `
      <div dir="${emailDirection(locale)}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color:#1a1a1a; line-height:1.5;">
        ${body}
        <p style="color:#9f9f9f;margin-top:24px;">${signOff(he)}</p>
        ${footer}
      </div>
    `;
}

function button(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${escapeHtml(label)}</a>`;
}

/** A quieter second link under the button — never a second button. */
function textLink(href: string, label: string): string {
  return `<p style="margin-top:12px;"><a href="${escapeHtml(href)}" style="color:#21544E;">${escapeHtml(label)}</a></p>`;
}

function paragraph(text: string): string {
  return `<p>${escapeHtml(text)}</p>`;
}

/** Numbered steps, as an ordered list in HTML and "1. …" lines in text. */
function stepsHtml(steps: string[]): string {
  return `<ol style="margin:16px 0;padding-inline-start:20px;">${steps
    .map((s) => `<li style="margin-bottom:8px;">${escapeHtml(s)}</li>`)
    .join("")}</ol>`;
}

function stepsText(steps: string[]): string {
  return steps.map((s, i) => `${i + 1}. ${s}`).join("\n");
}

function greetingFor(name: string, he: boolean): string {
  if (name) return he ? `שלום ${name},` : `Hi ${name},`;
  return he ? "שלום," : "Hi,";
}

function sessionsText(count: number, he: boolean): string {
  if (he) return count === 1 ? "טיפול אחד" : `${count} טיפולים`;
  return `${count} session${count === 1 ? "" : "s"}`;
}

function textFooter(he: boolean, unsubscribeLink: string | null): string[] {
  return [
    "",
    signOff(he),
    "",
    "—",
    footerText(he),
    ...(unsubscribeLink ? [`${unsubscribeLabel(he)}: ${unsubscribeLink}`] : []),
  ];
}

// ── a. Two hours after registration ───────────────────────────────────────

/**
 * With a package: the three steps to use it, and the button that opens the
 * therapists it covers. Without one: how Heali works, the therapist list, and
 * the packages as the quieter second link.
 */
export function welcomeFollowUpEmail(params: {
  name: string;
  /** Their newest package with sessions left, if they bought one by now. */
  heldPackage: {
    name: string;
    remainingSessions: number;
    /** Treatment types or specialties it covers, in `locale`; empty = every treatment. */
    coverage: string[];
    /** "מימוש טיפול" — the therapists this package can be used with. */
    redeemLink: string;
  } | null;
  discoveryLink: string;
  packagesLink: string;
  unsubscribeLink: string | null;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const greeting = greetingFor(params.name, he);
  const pkg = params.heldPackage;

  if (pkg) {
    const intro = he
      ? `בחבילה ${pkg.name} מחכים לך ${sessionsText(pkg.remainingSessions, he)}. ככה מתחילים:`
      : `${pkg.name} has ${sessionsText(pkg.remainingSessions, he)} waiting for you. Here's how to start:`;
    const steps = he
      ? [
          "לוחצים על \"מימוש טיפול\" ורואים את המטפלים שהחבילה שלך מכסה.",
          "בוחרים מטפל/ת ומועד שנוח לך, ושולחים בקשה.",
          "הטיפול יורד מהחבילה — אין מה לשלם בהזמנה.",
        ]
      : [
          "Tap \"Book a session\" to see the therapists your package covers.",
          "Choose a therapist and a time that suits you, and send the request.",
          "The session comes out of your package — there's nothing to pay when you book.",
        ];
    const coverage =
      pkg.coverage.length > 0
        ? he
          ? `ניתן לממש את החבילה ב: ${pkg.coverage.join(", ")}.`
          : `Your package covers: ${pkg.coverage.join(", ")}.`
        : null;
    const cta = he ? "מימוש טיפול" : "Book a session";
    return {
      subject: he ? "החבילה שלך מוכנה — ככה משתמשים בה" : "Your package is ready — here's how to use it",
      html: shell(
        locale,
        `
        <h1 style="color: #21544E;">${he ? "הכול מוכן לטיפול הראשון" : "All set for your first session"}</h1>
        ${paragraph(greeting)}
        ${paragraph(intro)}
        ${stepsHtml(steps)}
        ${coverage ? `<p style="color:#666;">${escapeHtml(coverage)}</p>` : ""}
        ${button(pkg.redeemLink, cta)}
      `,
        params.unsubscribeLink
      ),
      text: [
        greeting,
        "",
        intro,
        stepsText(steps),
        ...(coverage ? ["", coverage] : []),
        "",
        `${cta}: ${pkg.redeemLink}`,
        ...textFooter(he, params.unsubscribeLink),
      ].join("\n"),
    };
  }

  const intro = he
    ? "שמחים שהצטרפת! שלושה צעדים פשוטים לטיפול הראשון שלך:"
    : "We're so glad you joined. Three simple steps to your first session:";
  const steps = he
    ? [
        "מוצאים מטפל/ת — לפי סוג הטיפול, האזור או מה שחשוב לך.",
        "בוחרים מועד ושולחים בקשה. תשובה מגיעה תוך 24 שעות.",
        "בטיפול סורקים את קוד ה-QR של המטפל/ת, ואחר כך מספרים לנו איך היה.",
      ]
    : [
        "Find a therapist — by treatment, area or whatever matters to you.",
        "Pick a time and send a request. You'll hear back within 24 hours.",
        "At your session, scan your therapist's QR code — then tell us how it went.",
      ];
  const packagesTip = he
    ? "מתכננים סדרת טיפולים? בחבילת טיפולים רוכשים כמה טיפולים מראש ומממשים אותם בקצב שלך."
    : "Planning a series? With a treatment package you buy several sessions up front and use them at your own pace.";
  const cta = he ? "למציאת מטפל/ת" : "Find a therapist";
  const packagesLabel = he ? "לחבילות הטיפולים" : "See treatment packages";
  return {
    subject: he ? "ככה זה עובד ב-Heali" : "Here's how Heali works",
    html: shell(
      locale,
      `
        <h1 style="color: #21544E;">${he ? "ברוכים הבאים ל-Heali" : "Welcome to Heali"}</h1>
        ${paragraph(greeting)}
        ${paragraph(intro)}
        ${stepsHtml(steps)}
        ${button(params.discoveryLink, cta)}
        <p style="margin-top:24px;color:#666;">${escapeHtml(packagesTip)}</p>
        ${textLink(params.packagesLink, packagesLabel)}
      `,
      params.unsubscribeLink
    ),
    text: [
      greeting,
      "",
      intro,
      stepsText(steps),
      "",
      `${cta}: ${params.discoveryLink}`,
      "",
      packagesTip,
      `${packagesLabel}: ${params.packagesLink}`,
      ...textFooter(he, params.unsubscribeLink),
    ].join("\n"),
  };
}

// ── b. After the first completed treatment ────────────────────────────────

export function firstTreatmentEmail(params: {
  name: string;
  /** Empty when the therapist's name isn't known. */
  therapistName: string;
  /** Their therapist's profile, or the therapist list when it's no longer public. */
  bookAgainLink: string;
  /** The satisfaction survey — null once they've already rated this session. */
  reviewLink: string | null;
  unsubscribeLink: string | null;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const greeting = greetingFor(params.name, he);
  const thanks = params.therapistName
    ? he
      ? `תודה שבחרת ב-Heali לטיפול הראשון שלך עם ${params.therapistName}. מקווים שיצאת ממנו בתחושה טובה.`
      : `Thank you for choosing Heali for your first session with ${params.therapistName}. We hope you came away feeling good.`
    : he
      ? "תודה שבחרת ב-Heali לטיפול הראשון שלך. מקווים שיצאת ממנו בתחושה טובה."
      : "Thank you for choosing Heali for your first session. We hope you came away feeling good.";
  const momentum = he
    ? "טיפול אחד הוא התחלה מצוינת — וקביעת הטיפול הבא עוזרת לשמור על הרצף."
    : "One session is a great start — booking the next one helps you keep the momentum going.";
  const cta = he ? "לקביעת הטיפול הבא" : "Book your next session";
  const reviewAsk = he ? "יש לך דקה? נשמח לשמוע איך היה:" : "Got a minute? We'd love to hear how it went:";
  const reviewLabel = he ? "לדירוג הטיפול" : "Rate your session";

  return {
    subject: he ? "תודה על הטיפול הראשון שלך" : "Thank you for your first session",
    html: shell(
      locale,
      `
        <h1 style="color: #21544E;">${he ? "איזו התחלה יפה" : "What a lovely start"}</h1>
        ${paragraph(greeting)}
        ${paragraph(thanks)}
        ${paragraph(momentum)}
        ${button(params.bookAgainLink, cta)}
        ${
          params.reviewLink
            ? `<p style="margin-top:24px;color:#666;">${escapeHtml(reviewAsk)}</p>${textLink(params.reviewLink, reviewLabel)}`
            : ""
        }
      `,
      params.unsubscribeLink
    ),
    text: [
      greeting,
      "",
      thanks,
      momentum,
      "",
      `${cta}: ${params.bookAgainLink}`,
      ...(params.reviewLink ? ["", `${reviewAsk} ${params.reviewLink}`] : []),
      ...textFooter(he, params.unsubscribeLink),
    ].join("\n"),
  };
}

// ── c. Halfway through a package ──────────────────────────────────────────

export function packageMidpointEmail(params: {
  name: string;
  packageName: string;
  usedSessions: number;
  totalSessions: number;
  remainingSessions: number;
  /** "מימוש טיפול" — the therapists this package can be used with. */
  redeemLink: string;
  unsubscribeLink: string | null;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const greeting = greetingFor(params.name, he);
  const left = params.remainingSessions;
  const progress = he
    ? `מימשת ${params.usedSessions} מתוך ${params.totalSessions} הטיפולים בחבילה ${params.packageName}, ו${
        left === 1 ? "נשאר לך עוד טיפול אחד" : `נשארו לך עוד ${left} טיפולים`
      }.`
    : `You've used ${params.usedSessions} of the ${params.totalSessions} sessions in ${params.packageName} — ${sessionsText(left, he)} to go.`;
  const nudge = he
    ? "זה זמן טוב לקבוע את הטיפול הבא ולשמור על הקצב."
    : "Now's a good time to book your next session and keep up the rhythm.";
  const cta = he ? "מימוש טיפול" : "Book my next session";

  return {
    subject: he ? "עברת חצי מהחבילה — כל הכבוד!" : "You're halfway through your package",
    html: shell(
      locale,
      `
        <h1 style="color: #21544E;">${he ? "חצי דרך!" : "Halfway there!"}</h1>
        ${paragraph(greeting)}
        ${paragraph(progress)}
        ${paragraph(nudge)}
        ${button(params.redeemLink, cta)}
      `,
      params.unsubscribeLink
    ),
    text: [
      greeting,
      "",
      progress,
      nudge,
      "",
      `${cta}: ${params.redeemLink}`,
      ...textFooter(he, params.unsubscribeLink),
    ].join("\n"),
  };
}

// ── d. After a package's last session ─────────────────────────────────────

export function packageFinishedEmail(params: {
  name: string;
  packageName: string;
  totalSessions: number;
  /** The same package again (`/packages?buy=…`), or the catalogue when it's gone. */
  buyAgainLink: string;
  /** Other catalogue packages for the same treatment types, at most a couple. */
  similar: { name: string; link: string }[];
  /** The catalogue — offered under the button when the button buys this exact package. */
  packagesLink: string | null;
  unsubscribeLink: string | null;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const greeting = greetingFor(params.name, he);
  const single = params.totalSessions === 1;
  const done = he
    ? `${
        single
          ? `מימשת את הטיפול בחבילה ${params.packageName}.`
          : `מימשת את כל ${params.totalSessions} הטיפולים בחבילה ${params.packageName}.`
      } כל הכבוד על הזמן שהקדשת לעצמך!`
    : `${
        single
          ? `You've used the session in ${params.packageName}.`
          : `You've used all ${params.totalSessions} sessions in ${params.packageName}.`
      } Well done for making time for yourself!`;
  const next = he
    ? "רוצה להמשיך? אפשר לרכוש את אותה החבילה שוב, או לבחור חבילה אחרת שמתאימה לך עכשיו."
    : "Want to keep going? Get the same package again, or choose another one that suits you now.";
  const cta = he ? "לרכישת חבילה נוספת" : "Get another package";
  const similarTitle = he ? "אולי יתאימו לך גם:" : "You might also like:";
  const allLabel = he ? "לכל החבילות" : "See all packages";

  return {
    subject: he
      ? `סיימת את החבילה ${params.packageName} — מה הלאה?`
      : `You've finished ${params.packageName} — what's next?`,
    html: shell(
      locale,
      `
        <h1 style="color: #21544E;">${he ? "סיימת את החבילה 🎉" : "Package complete 🎉"}</h1>
        ${paragraph(greeting)}
        ${paragraph(done)}
        ${paragraph(next)}
        ${button(params.buyAgainLink, cta)}
        ${
          params.similar.length > 0
            ? `<p style="margin-top:24px;color:#666;">${escapeHtml(similarTitle)}</p>
        <ul style="margin:8px 0;padding-inline-start:20px;">${params.similar
          .map((s) => `<li><a href="${escapeHtml(s.link)}" style="color:#21544E;">${escapeHtml(s.name)}</a></li>`)
          .join("")}</ul>`
            : ""
        }
        ${params.packagesLink ? textLink(params.packagesLink, allLabel) : ""}
      `,
      params.unsubscribeLink
    ),
    text: [
      greeting,
      "",
      done,
      next,
      "",
      `${cta}: ${params.buyAgainLink}`,
      ...(params.similar.length > 0
        ? ["", similarTitle, ...params.similar.map((s) => `- ${s.name}: ${s.link}`)]
        : []),
      ...(params.packagesLink ? ["", `${allLabel}: ${params.packagesLink}`] : []),
      ...textFooter(he, params.unsubscribeLink),
    ].join("\n"),
  };
}
