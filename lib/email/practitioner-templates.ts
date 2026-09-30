/**
 * Therapist account emails that aren't about a booking — PRD §7.2.
 *
 *  - "Your profile is under review", sent the moment the therapist submits.
 *  - "Your profile is published", sent when an approved therapist who was
 *    held back only by a missing photo (note #53) uploads one.
 *
 * Language: the therapist's stored preference, resolved by the caller through
 * `lib/email/locale.ts` — both emails can go out from a request made in either
 * language, and the reader is the therapist, not whoever triggered the send.
 *
 * Every value that came from a person (their name) is HTML-escaped here, so a
 * name typed with markup in it can't inject anything into the email.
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

function shellOpen(locale: Locale) {
  return `<div dir="${emailDirection(locale)}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1a1a1a; line-height: 1.6;">`;
}

function signOff(locale: Locale) {
  return `<p style="color:#9f9f9f;margin-top:24px;">${
    locale === "en" ? "The Heali team" : "צוות Heali"
  }</p></div>`;
}

function button(href: string, label: string) {
  return `<a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:8px;">${label}</a>`;
}

/**
 * PRD §7.2 — "Practitioner receives an email indicating their profile is
 * under review." Says what happens next and that edits stay open meanwhile
 * (§7.3), so the therapist isn't left wondering whether to wait or act.
 */
export function practitionerUnderReviewEmail(params: {
  practitionerName: string;
  /** Where they can keep editing their details while they wait. */
  profileUrl: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const name = escapeHtml(params.practitionerName.trim());
  return {
    subject: he ? "הפרופיל שלך התקבל ונמצא בבדיקה" : "Your profile is under review",
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${he ? "תודה שהצטרפת ל-Heali!" : "Thank you for joining Heali!"}</h1>
      <p>${
        he ? (name ? `שלום ${name},` : "שלום,") : name ? `Hi ${name},` : "Hi,"
      }</p>
      <p>${
        he
          ? "הפרופיל שלך התקבל ונמצא כעת בבדיקה של צוות Heali. הבדיקה נמשכת בדרך כלל כמה ימים."
          : "We've received your profile and the Heali team is now reviewing it. A review usually takes a few days."
      }</p>
      <p>${
        he
          ? "עד לאישור, הפרופיל גלוי לצוות Heali בלבד ולא למטופלים. נעדכן אותך במייל ברגע שהוא יאושר."
          : "Until it's approved, your profile is visible to the Heali team only, not to patients. We'll email you as soon as it's approved."
      }</p>
      <p>${
        he
          ? "בינתיים אפשר להשלים את פרטי הבנק ולעדכן את זמני הקבלה שלך."
          : "In the meantime you can complete your bank details and set your availability."
      }</p>
      ${button(params.profileUrl, he ? "לאזור האישי" : "Go to my account")}
    ${signOff(locale)}`,
  };
}

/**
 * Note #53 — approval alone doesn't publish a therapist without a photo. When
 * the photo arrives the profile goes live on its own, and this tells them so.
 */
export function practitionerProfilePublishedEmail(params: {
  practitionerName: string;
  /** The public profile patients now see. */
  publicProfileUrl: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const name = escapeHtml(params.practitionerName.trim());
  return {
    subject: he ? "הפרופיל שלך פורסם ב-Heali" : "Your Heali profile is live",
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${he ? "הפרופיל שלך באוויר" : "Your profile is live"}</h1>
      <p>${
        he ? (name ? `שלום ${name},` : "שלום,") : name ? `Hi ${name},` : "Hi,"
      }</p>
      <p>${
        he
          ? "תודה שהעלית תמונת פרופיל. הפרופיל שלך מופיע עכשיו ברשימת המטפלים, ומטופלים יכולים למצוא אותך ולקבוע טיפול."
          : "Thanks for adding a profile photo. Your profile now appears in the therapist list, where patients can find you and book a session."
      }</p>
      ${button(params.publicProfileUrl, he ? "צפייה בפרופיל שלי" : "View my profile")}
    ${signOff(locale)}`,
  };
}

/**
 * Therapist Agreement §18.2 — Heali suspended the therapist, or lifted the
 * suspension. While suspended the profile is hidden and takes no new bookings;
 * they can still log in, and sessions already booked stand.
 */
export function practitionerSuspensionEmail(params: {
  practitionerName: string;
  suspended: boolean;
  /** Admin's reason — only sent with a suspension. */
  reason?: string | null;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const name = escapeHtml(params.practitionerName.trim());
  const greeting = he ? (name ? `שלום ${name},` : "שלום,") : name ? `Hi ${name},` : "Hi,";
  const reason = params.reason?.trim() ? escapeHtml(params.reason.trim()) : "";

  if (!params.suspended) {
    return {
      subject: he ? "הפרופיל שלך ב-Heali פעיל שוב" : "Your Heali profile is active again",
      html: `${shellOpen(locale)}
        <h1 style="color: #21544E;">${he ? "ההשעיה הוסרה" : "Your suspension has been lifted"}</h1>
        <p>${greeting}</p>
        <p>${
          he
            ? "הפרופיל שלך פעיל שוב, ומטופלים יכולים למצוא אותך ולקבוע טיפול."
            : "Your profile is active again, and patients can find you and book sessions."
        }</p>
      ${signOff(locale)}`,
    };
  }

  return {
    subject: he ? "הפרופיל שלך ב-Heali הושעה" : "Your Heali profile has been suspended",
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${he ? "הפרופיל שלך הושעה" : "Your profile has been suspended"}</h1>
      <p>${greeting}</p>
      <p>${
        he
          ? "הפרופיל שלך הוסתר מהאתר ולא ניתן לקבוע אצלך טיפולים חדשים. אפשר עדיין להתחבר לחשבון, וטיפולים שכבר נקבעו נשארים בתוקף."
          : "Your profile has been hidden from the site and new sessions can't be booked with you. You can still log in, and sessions already booked stand."
      }</p>
      ${reason ? `<p><strong>${he ? "סיבה:" : "Reason:"}</strong> ${reason}</p>` : ""}
      <p>${he ? "לשאלות אפשר לפנות אלינו בכתובת info@heali.co.il." : "For questions, contact us at info@heali.co.il."}</p>
    ${signOff(locale)}`,
  };
}
