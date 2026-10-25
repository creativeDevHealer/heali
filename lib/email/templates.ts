/**
 * Email notification templates — stubs for Resend integration.
 * These return HTML strings. When Resend is configured, use these with:
 *   await resend.emails.send({ from, to, subject, html })
 *
 * Every template takes an optional `locale` and branches both the subject and
 * the body on it. Email can't read the language cookie the UI uses — a reminder
 * sent by a job at 03:00 has no request behind it — so the caller resolves the
 * recipient's stored preference (`lib/email/locale.ts`) and passes it in. The
 * default is Hebrew, which is both the product default and the right answer for
 * a recipient we know nothing about.
 *
 * The wrapper's `dir` follows the locale: an English message laid out
 * right-to-left is worse than an untranslated one.
 *
 * Everything a person typed or named — names, treatment types a therapist
 * entered, reasons, messages — goes through `escapeHtml` before it reaches the
 * body, and so do the links. Subjects are plain text and stay unescaped.
 *
 * TODO: Replace with React Email components when Resend credentials available.
 */

import { emailDirection } from "@/lib/email/locale";
import { LEGAL_DOCUMENTS } from "@/lib/legal/documents";
import { mustArriveAccompanied, type BookingMinor } from "@/lib/bookings/minor";
import type { Locale } from "@/i18n/request";

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Typed text shown as a block: escaped, with its line breaks kept. */
function escapeMultiline(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, "<br />");
}

/**
 * What a booking adds beyond the slot — Terms §4 (its length, and whether it
 * is for a minor) and §11.1 (a spa venue's own terms). Every field is optional
 * so a caller that doesn't know them still sends a valid email.
 */
export interface BookingEmailDetails {
  /** The length snapshotted on the booking. */
  durationMinutes?: number | null;
  /** Set when the account holder booked for a minor. */
  minor?: BookingMinor | null;
  /** The session is at a spa, whose terms the patient accepted when booking. */
  atSpa?: boolean;
}

/**
 * The booking's length, minor details and venue note as email paragraphs.
 * `audience` decides the spa wording: the patient is reminded the venue's terms
 * apply, the therapist that the patient accepted them.
 */
function bookingDetailsHtml(
  details: BookingEmailDetails,
  he: boolean,
  audience: "patient" | "practitioner"
): string {
  const parts: string[] = [];
  if (details.durationMinutes && details.durationMinutes > 0) {
    parts.push(
      `<p><strong>${he ? "משך הטיפול:" : "Session length:"}</strong> ${
        he ? `${details.durationMinutes} דקות` : `${details.durationMinutes} minutes`
      }</p>`
    );
  }
  if (details.minor) {
    const { name, age, guardianName } = details.minor;
    const accompanied = mustArriveAccompanied(age);
    parts.push(`
        <div style="background:#FFF4D6;border-radius:8px;padding:12px;margin:12px 0;color:#5c4200;">
          <p style="margin:0 0 4px;"><strong>${
            he
              ? `הטיפול עבור קטין/ה: ${escapeHtml(name)}, בן/בת ${escapeHtml(age)}`
              : `This session is for a minor: ${escapeHtml(name)}, age ${escapeHtml(age)}`
          }</strong></p>
          <p style="margin:0 0 4px;">${
            he ? `הורה/אפוטרופוס: ${escapeHtml(guardianName)}` : `Parent/guardian: ${escapeHtml(guardianName)}`
          }</p>
          <p style="margin:0;">${
            accompanied
              ? he
                ? "מתחת לגיל 16 — יש להגיע בליווי מבוגר/ת."
                : "Under 16 — must arrive accompanied by an adult."
              : he
                ? "בגיל 16–17 — רשאי/ת להגיע ללא ליווי, בהסכמת ההורה."
                : "Aged 16–17 — may arrive alone, with the parent's consent."
          }</p>
        </div>`);
  }
  if (details.atSpa) {
    parts.push(
      `<p style="background:#f4f7f7;border-radius:8px;padding:12px;">${
        audience === "patient"
          ? he
            ? "הטיפול מתקיים בספא: בנוסף לתנאי השימוש של Heali חלים עליו גם תנאי המקום שאישרת בעת ההזמנה, כולל תנאי הביטול שלו."
            : "This session is at a spa: on top of Heali's Terms of Use, the venue's own terms you accepted when booking apply, including its cancellation conditions."
          : he
            ? "המטופל/ת קרא/ה ואישר/ה את תנאי המקום בעת ההזמנה."
            : "The patient read and accepted your venue's terms when booking."
      }</p>`
    );
  }
  return parts.join("");
}

export function bookingConfirmedEmail(
  params: {
    patientName: string;
    practitionerName: string;
    domain: string;
    date: string;
    time: string;
    calendarLink: string;
    locale?: Locale;
  } & BookingEmailDetails
) {
  const he = params.locale !== "en";
  const practitioner = escapeHtml(params.practitionerName);
  return {
    subject: he
      ? `אישור טיפול — ${params.domain} עם ${params.practitionerName}`
      : `Booking confirmed — ${params.domain} with ${params.practitionerName}`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "הטיפול שלך אושר!" : "Your session is confirmed"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.patientName)},` : `Hi ${escapeHtml(params.patientName)},`}</p>
        <p>${he
          ? `הטיפול שלך עם <strong>${practitioner}</strong> אושר.`
          : `Your session with <strong>${practitioner}</strong> has been confirmed.`}</p>
        <p><strong>${he ? "סוג טיפול:" : "Treatment:"}</strong> ${escapeHtml(params.domain)}</p>
        <p><strong>${he ? "תאריך:" : "Date:"}</strong> ${escapeHtml(params.date)}</p>
        <p><strong>${he ? "שעה:" : "Time:"}</strong> ${escapeHtml(params.time)}</p>
        ${bookingDetailsHtml(params, he, "patient")}
        <a href="${escapeHtml(params.calendarLink)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "הוסף ליומן Google" : "Add to Google Calendar"}</a>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

export function bookingDeclinedEmail(params: {
  patientName: string;
  practitionerName: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  return {
    subject: he ? "הטיפול שלך לא אושר" : "Your booking wasn't accepted",
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "הטיפול לא אושר" : "Booking not accepted"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.patientName)},` : `Hi ${escapeHtml(params.patientName)},`}</p>
        <p>${he
          ? `לצערנו, הטיפול עם ${escapeHtml(params.practitionerName)} לא אושר.`
          : `Unfortunately, your session with ${escapeHtml(params.practitionerName)} was not accepted.`}</p>
        <p>${he ? "ניתן לחפש מטפלים אחרים באתר." : "You can browse other therapists on the site and book a different time."}</p>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

export function bookingCanceledEmail(params: {
  patientName: string;
  /** How much money moved. 0 when nothing was charged in the first place. */
  amount: number;
  /** "wallet" = credited to wallet (late cancellation), "card" = refunded to the card on file, "none" = no money to refund. */
  refundDestination: "wallet" | "card" | "none";
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  const refundLine = (() => {
    if (params.amount <= 0 || params.refundDestination === "none") return "";
    if (params.refundDestination === "wallet") {
      return he
        ? `<p>סכום של <strong>₪${params.amount}</strong> זוכה לארנק שלך וניתן יהיה להשתמש בו בעת הזמנת טיפול חדש.</p>`
        : `<p><strong>₪${params.amount}</strong> has been credited to your wallet and can be used towards your next booking.</p>`;
    }
    return he
      ? `<p>סכום של <strong>₪${params.amount}</strong> יוחזר לכרטיס האשראי שלך תוך 3–5 ימי עסקים.</p>`
      : `<p><strong>₪${params.amount}</strong> will be refunded to your card within 3–5 business days.</p>`;
  })();
  const subjectSuffix = params.refundDestination === "wallet"
    ? (he ? " — זיכוי לארנק" : " — credited to wallet")
    : params.refundDestination === "card"
      ? (he ? " — החזר לכרטיס" : " — refunded to card")
      : "";

  return {
    subject: `${he ? "ביטול טיפול" : "Session canceled"}${subjectSuffix}`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "הטיפול בוטל" : "Your session was canceled"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.patientName)},` : `Hi ${escapeHtml(params.patientName)},`}</p>
        <p>${he ? "הטיפול שלך בוטל בהצלחה." : "Your session has been canceled."}</p>
        ${refundLine}
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

export function practitionerReviewReceivedEmail(params: {
  practitionerName: string;
  rating: number;
  reviewerName: string;
  locale?: Locale;
}) {
  // Don't include the comment text — reviews go through admin moderation, so
  // exposing unmoderated content (which might be abusive) to the practitioner
  // before approval would be a footgun.
  const he = params.locale !== "en";
  return {
    subject: he ? "דירוג חדש שהתקבל" : "New review received",
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "דירוג חדש על הטיפול שלך" : "A new review of your session"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.practitionerName)},` : `Hi ${escapeHtml(params.practitionerName)},`}</p>
        <p>${he
          ? `<strong>${escapeHtml(params.reviewerName)}</strong> השאיר/ה לך דירוג חדש:`
          : `<strong>${escapeHtml(params.reviewerName)}</strong> left you a new rating:`}</p>
        <p style="font-size:28px;font-weight:bold;color:#13D464;margin:16px 0;">${escapeHtml(params.rating)}/5 ⭐</p>
        <p>${he
          ? "הדירוג ממתין לבדיקת הצוות ויופיע בפרופיל שלך לאחר אישור."
          : "The review is waiting on our team's moderation and will appear on your profile once it's approved."}</p>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

export function surveyEmail(params: {
  patientName: string;
  practitionerName: string;
  surveyUrl: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  return {
    subject: he
      ? `איך היה הטיפול עם ${params.practitionerName}?`
      : `How was your session with ${params.practitionerName}?`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "ספר/י לנו איך היה" : "Tell us how it went"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.patientName)},` : `Hi ${escapeHtml(params.patientName)},`}</p>
        <p>${he
          ? `מקווים שנהנית מהטיפול עם ${escapeHtml(params.practitionerName)}!`
          : `We hope you enjoyed your session with ${escapeHtml(params.practitionerName)}.`}</p>
        <p>${he ? "נשמח אם תדרג/י את החוויה:" : "It takes a minute to rate the experience:"}</p>
        <a href="${escapeHtml(params.surveyUrl)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "דרג/י את הטיפול" : "Rate your session"}</a>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

export function practitionerNewBookingEmail(
  params: {
    practitionerName: string;
    patientName: string;
    domain: string;
    date: string;
    time: string;
    locale?: Locale;
  } & BookingEmailDetails
) {
  const he = params.locale !== "en";
  const patient = escapeHtml(params.patientName);
  const domain = escapeHtml(params.domain);
  return {
    subject: he ? "טיפול חדש ממתין לאישורך" : "New booking waiting for your approval",
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "טיפול חדש!" : "New booking"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.practitionerName)},` : `Hi ${escapeHtml(params.practitionerName)},`}</p>
        <p>${he
          ? `<strong>${patient}</strong> הזמין/ה טיפול ${domain}.`
          : `<strong>${patient}</strong> booked a ${domain} session with you.`}</p>
        <p><strong>${he ? "תאריך:" : "Date:"}</strong> ${escapeHtml(params.date)}</p>
        <p><strong>${he ? "שעה:" : "Time:"}</strong> ${escapeHtml(params.time)}</p>
        ${bookingDetailsHtml(params, he, "practitioner")}
        <p>${he ? "יש לאשר או לדחות את הטיפול בדשבורד." : "Approve or decline it from your dashboard."}</p>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

function hoursLabel(hours: number, he: boolean): string {
  if (he) return hours === 1 ? "שעה" : hours === 2 ? "שעתיים" : `${hours} שעות`;
  return hours === 1 ? "an hour" : `${hours} hours`;
}

/**
 * The reminder a therapist gets while a booking waits for them — bookings are
 * never approved automatically (client, 2026-09-11).
 */
export function practitionerApprovalReminderEmail(params: {
  practitionerName: string;
  patientName: string;
  domain: string;
  date: string;
  time: string;
  hoursWaiting: number;
  dashboardUrl: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  const waited = hoursLabel(params.hoursWaiting, he);
  const patient = escapeHtml(params.patientName);
  const domain = escapeHtml(params.domain);
  return {
    subject: he
      ? `תזכורת: טיפול ממתין לאישורך — ${params.date} ${params.time}`
      : `Reminder: a booking is waiting for your approval — ${params.date} ${params.time}`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "טיפול ממתין לאישורך" : "A booking is waiting for you"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.practitionerName)},` : `Hi ${escapeHtml(params.practitionerName)},`}</p>
        <p>${he
          ? `<strong>${patient}</strong> ממתין/ה ${waited} לאישור הטיפול${domain ? ` (${domain})` : ""}.`
          : `<strong>${patient}</strong> has been waiting ${waited} for you to approve their${domain ? ` ${domain}` : ""} session.`}</p>
        <p><strong>${he ? "תאריך:" : "Date:"}</strong> ${escapeHtml(params.date)}</p>
        <p><strong>${he ? "שעה:" : "Time:"}</strong> ${escapeHtml(params.time)}</p>
        <p>${he
          ? "הטיפול לא מאושר עד שתאשר/י אותו, והמטופל/ת ממתין/ה לתשובה. נא לאשר או לדחות בהקדם."
          : "The session isn't confirmed until you approve it, and your patient is waiting to hear back. Please approve or decline it soon."}</p>
        <a href="${escapeHtml(params.dashboardUrl)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "לאישור הטיפול" : "Review the booking"}</a>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

/** Tells the Heali team a therapist still hasn't answered a booking. */
export function adminBookingAwaitingApprovalEmail(params: {
  practitionerName: string;
  patientName: string;
  domain: string;
  date: string;
  time: string;
  hoursWaiting: number;
  adminUrl: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  const waited = hoursLabel(params.hoursWaiting, he);
  const practitioner = escapeHtml(params.practitionerName);
  const patient = escapeHtml(params.patientName);
  const domain = escapeHtml(params.domain);
  return {
    subject: he
      ? `טיפול לא אושר על ידי המטפל — ${params.practitionerName}, ${params.date} ${params.time}`
      : `Booking not approved by the therapist — ${params.practitionerName}, ${params.date} ${params.time}`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "טיפול ממתין לאישור המטפל" : "A booking is still awaiting the therapist"}</h1>
        <p>${he
          ? `<strong>${practitioner}</strong> עדיין לא אישר/ה את הטיפול של <strong>${patient}</strong>${domain ? ` (${domain})` : ""} — ממתין ${waited}.`
          : `<strong>${practitioner}</strong> still hasn't approved <strong>${patient}</strong>'s${domain ? ` ${domain}` : ""} session — waiting ${waited}.`}</p>
        <p><strong>${he ? "מועד הטיפול:" : "Session:"}</strong> ${escapeHtml(params.date)} ${escapeHtml(params.time)}</p>
        <p>${he
          ? "המטפל/ת קיבל/ה תזכורת. כדאי ליצור קשר עם המטפל/ת או עם המטופל/ת."
          : "The therapist has been reminded. You may want to contact them, or the patient."}</p>
        <a href="${escapeHtml(params.adminUrl)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "למסך הטיפולים" : "Open treatments"}</a>
        <p style="color:#9f9f9f;margin-top:24px;">Heali</p>
      </div>
    `,
  };
}

export function practitionerApprovedEmail(params: {
  practitionerName: string;
  /**
   * The QR code as a hosted PNG (practitionerQrImageUrl). Not a data: URL —
   * Gmail and Outlook strip those, and the therapist got an email with no code.
   */
  qrImageUrl: string;
  scanUrl: string;
  changedFieldLabels?: string[];
  /**
   * #53 — a therapist approved without a photo stays hidden until they upload
   * one (lib/practitioners/publication.ts publishes them then). Defaults to
   * published, the usual case.
   */
  isPublished?: boolean;
  /**
   * practitioner_profiles.gender — client notes 2026-10-25: the greeting
   * follows it ("ברוכה הבאה" / "ברוך הבא"). Anything else keeps the neutral form.
   */
  gender?: string | null;
  /** Client notes 2026-10-25 — the site, their public profile and the agreement. */
  siteUrl: string;
  profileUrl: string;
  agreementUrl: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  const changes = params.changedFieldLabels ?? [];
  const published = params.isPublished !== false;
  const welcome = !he
    ? "Welcome to Heali!"
    : params.gender === "female"
      ? "ברוכה הבאה ל-Heali!"
      : params.gender === "male"
        ? "ברוך הבא ל-Heali!"
        : "ברוך/ה הבא/ה ל-Heali!";
  const link = (href: string, label: string) =>
    `<a href="${escapeHtml(href)}" style="color:#21544E;font-weight:bold;">${label}</a>`;
  const statusBlock = changes.length === 0
    ? `<p style="font-size:16px;color:#21544E;font-weight:600;">${he ? "אושרת!" : "You're approved!"}</p>`
    : `
      <p style="font-size:16px;color:#21544E;font-weight:600;margin-bottom:6px;">${he ? "אושרת עם עדכונים" : "Approved, with edits"}</p>
      <p style="margin:0 0 6px;">${he ? "השדות הבאים עודכנו על ידי הצוות:" : "Our team updated the following fields:"}</p>
      <ul style="margin:0 0 12px;padding-inline-start:18px;">
        ${changes.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
      </ul>`;

  return {
    subject: changes.length === 0
      ? (he ? "הפרופיל שלך אושר!" : "Your profile is approved!")
      : (he ? "הפרופיל שלך אושר — בוצעו עדכונים" : "Your profile is approved — with edits"),
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${welcome}</h1>
        <p>${he ? `שלום ${escapeHtml(params.practitionerName)},` : `Hi ${escapeHtml(params.practitionerName)},`}</p>
        ${statusBlock}
        <p>${published
          ? he
            // Client notes 2026-10-25 — their wording, verbatim.
            ? "הפרופיל שלך גלוי למטופלים. ניתן להדפיס את ה-QR שלהלן. מטופלים יסרקו את הקוד על מנת לאשר את הטיפול בפועל."
            : "Your profile is visible to patients. You can print the QR code below. Patients scan it to confirm that the session actually took place."
          : he
            ? "כדי שהפרופיל שלך יופיע למטופלים חסרה רק תמונת פרופיל — מעלים אותה מעמוד הפרופיל, והפרופיל יתפרסם מיד. בינתיים כבר ניתן להדפיס את ה-QR שלהלן. מטופלים יסרקו את הקוד על מנת לאשר את הטיפול בפועל."
            : "Your profile will be visible to patients as soon as you add a profile photo on your profile page — it goes live straight away. You can already print the QR code below. Patients scan it to confirm that the session actually took place."}</p>
        <div style="text-align:center;margin:24px 0;padding:24px;border:2px solid #21544E;border-radius:12px;">
          <img src="${escapeHtml(params.qrImageUrl)}" alt="${he ? "קוד QR לאישור הגעה" : "Attendance QR code"}" width="240" height="240" style="display:block;margin:0 auto;width:240px;height:240px;" />
          <div style="font-size:12px;color:#666;margin-top:12px;word-break:break-all;">${escapeHtml(params.scanUrl)}</div>
          <a href="${escapeHtml(params.qrImageUrl)}" style="display:inline-block;margin-top:12px;color:#21544E;font-weight:bold;">${he ? "לפתיחת קוד ה-QR להדפסה" : "Open the QR code to print"}</a>
        </div>
        <ul style="margin:0 0 12px;padding-inline-start:18px;line-height:1.8;">
          <li>${link(params.siteUrl, he ? "לאתר Heali" : "The Heali website")}</li>
          <li>${link(params.profileUrl, he ? "לפרופיל הציבורי שלך" : "Your public profile")}</li>
          <li>${link(params.agreementUrl, he ? "להסכם המטפל" : "The therapist agreement")}</li>
        </ul>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

/**
 * PRD §9.3 — the patient scanned the therapist's QR code and their attendance
 * is confirmed. Tells the therapist the session is recorded as completed.
 */
export function practitionerAttendanceConfirmedEmail(params: {
  practitionerName: string;
  patientName: string;
  domain: string;
  date: string;
  time: string;
  dashboardUrl: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  const patient = escapeHtml(params.patientName);
  const domain = escapeHtml(params.domain);
  return {
    subject: he
      ? `${params.patientName} אישר/ה הגעה לטיפול`
      : `${params.patientName} confirmed their attendance`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "ההגעה לטיפול אושרה" : "Attendance confirmed"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.practitionerName)},` : `Hi ${escapeHtml(params.practitionerName)},`}</p>
        <p>${he
          ? `<strong>${patient}</strong> סרק/ה את קוד ה-QR שלך ואישר/ה הגעה לטיפול${domain ? ` ${domain}` : ""}. הטיפול סומן כהושלם.`
          : `<strong>${patient}</strong> scanned your QR code and confirmed they attended their${domain ? ` ${domain}` : ""} session. It is now marked as completed.`}</p>
        <p><strong>${he ? "תאריך:" : "Date:"}</strong> ${escapeHtml(params.date)}</p>
        <p><strong>${he ? "שעה:" : "Time:"}</strong> ${escapeHtml(params.time)}</p>
        <p>${he
          ? "בעוד כשעתיים יישלח למטופל/ת סקר שביעות רצון."
          : "In about two hours we'll send the patient a short satisfaction survey."}</p>
        <a href="${escapeHtml(params.dashboardUrl)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "לדשבורד" : "Open your dashboard"}</a>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

// Sent to the Heali support inbox when someone submits the public contact form.
// Reply-to is set to the submitter's email so the team can respond directly.
export function contactFormEmail(params: {
  name: string;
  phone: string;
  email: string;
  message: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  return {
    subject: he ? `יצירת קשר — ${params.name}` : `Contact form — ${params.name}`,
    replyTo: params.email,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "פנייה חדשה דרך טופס יצירת קשר" : "New contact form submission"}</h1>
        <p><strong>${he ? "שם:" : "Name:"}</strong> ${escapeHtml(params.name)}</p>
        <p><strong>${he ? "טלפון:" : "Phone:"}</strong> ${escapeHtml(params.phone)}</p>
        <p><strong>${he ? "אימייל:" : "Email:"}</strong> ${escapeHtml(params.email)}</p>
        <p><strong>${he ? "הודעה:" : "Message:"}</strong></p>
        <div style="white-space: pre-wrap; padding: 12px; background: #f9f9f9; border-radius: 8px;">${escapeHtml(params.message)}</div>
      </div>
    `,
  };
}

// Sent when the therapist ticks the agreement checkbox at the end of
// onboarding — their copy of what they just signed: the agreement’s own
// summary of the key terms, and a link to the full text on the site.
export function practitionerAgreementCopyEmail(params: {
  practitionerName: string;
  signedAt: string;
  /** Where the signed agreement can be read in full. */
  agreementUrl: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  const doc = LEGAL_DOCUMENTS.therapistAgreement;
  // The key terms as the agreement itself summarises them, so the copy holds
  // the numbers that matter (payout, commission, payment terms) and links to
  // the full text rather than repeating it.
  const summary = doc.summary
    .map(
      (row) =>
        `<p style="margin:0 0 6px;"><strong>${row.label}:</strong> ${row.value}</p>`
    )
    .join("");
  return {
    subject: he ? "עותק של הסכם המטפל בהילי" : "Your copy of the Heali therapist agreement",
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto; line-height: 1.6;">
        <h1 style="color: #21544E;">${he ? "הסכם מטפל — עותק" : "Therapist agreement — your copy"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.practitionerName)},` : `Hi ${escapeHtml(params.practitionerName)},`}</p>
        <p>${he
          ? `זהו עותק של ההסכם שאישרת בתאריך <strong>${escapeHtml(params.signedAt)}</strong>.`
          : `This is a copy of the agreement you accepted on <strong>${escapeHtml(params.signedAt)}</strong>.`}</p>

        <h3 style="color: #21544E; margin-top: 24px;">${doc.title}</h3>
        <p>${he ? "עיקרי ההסכם:" : "The main terms (the agreement is written in Hebrew):"}</p>
        <div dir="rtl" style="background:#f4f7f7;border-radius:10px;padding:16px;margin:12px 0;">${summary}</div>
        <p><a href="${escapeHtml(params.agreementUrl)}" style="display:inline-block;padding:12px 24px;background:#21544E;color:#ffffff;border-radius:8px;text-decoration:none;font-weight:bold;">${
          he ? "לקריאת ההסכם המלא" : "Read the full agreement"
        }</a></p>

        <p style="color: #9f9f9f; margin-top: 24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

/**
 * The gift email an employee receives — B2B notes #70–#71.
 *
 * The claim link is the whole point of the message, so it leads; everything
 * else exists to tell them it's real and what it's worth.
 *
 * Sent to a whole roster at once, so the caller should resolve languages with
 * `localesForEmails` — one query for the batch, not one per recipient.
 */
export function orgGiftEmail(params: {
  fullName: string;
  orgName: string;
  packageLabel: string;
  amount: number;
  claimLink: string;
  /** A personal greeting from the company, as typed in the send wizard. */
  greeting?: string | null;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  // Typed by the organisation, so escaped before it goes into the HTML.
  const greeting = params.greeting?.trim() ? escapeMultiline(params.greeting.trim()) : "";
  const orgName = escapeHtml(params.orgName);
  return {
    subject: he
      ? `${params.orgName} שלחו לך הטבת Heali Gifts`
      : `${params.orgName} sent you a Heali Gifts benefit`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "קיבלת הטבת Heali Gifts 🎁" : "You've received Heali Gifts 🎁"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.fullName)},` : `Hi ${escapeHtml(params.fullName)},`}</p>
        <p>${he
          ? `<strong>${orgName}</strong> שלחו לך הטבת בריאות אישית — Heali Gifts.`
          : `<strong>${orgName}</strong> sent you a personal wellness benefit — Heali Gifts.`}</p>
        ${greeting
          ? `<blockquote style="margin:16px 0;padding:12px 16px;background:#f4f7f7;border-radius:10px;border-inline-start:4px solid #21544E;">${greeting}<br /><span style="color:#666;font-size:13px;">— ${orgName}</span></blockquote>`
          : ""}
        <p><strong>${he ? "סוג ההטבה:" : "Benefit:"}</strong> ${escapeHtml(params.packageLabel)}</p>
        <p><strong>${he ? "שווי:" : "Value:"}</strong> ₪${escapeHtml(params.amount)}</p>
        <a href="${escapeHtml(params.claimLink)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "קבלת ההטבה" : "Claim your benefit"}</a>
        <p style="margin-top:16px;">${he
          ? "הקרדיט ייטען לארנק שלך, ואפשר לקבוע טיפול אצל כל מטפל בפלטפורמה. ההטבה בתוקף לשנתיים ממועד ההקצאה."
          : "The credit is loaded into your wallet, and you can book a session with any therapist on the platform. The benefit is valid for two years from when it was allocated."}</p>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

/** #53 — team access invite for the org dashboard. */
export function orgTeamInviteEmail(params: {
  orgName: string;
  joinLink: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  return {
    subject: he
      ? `הוזמנת לנהל את חשבון ${params.orgName} ב-Heali`
      : `You've been invited to manage ${params.orgName} on Heali`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "הוזמנת לצוות" : "You've been invited to the team"}</h1>
        <p>${he
          ? `הוזמנת לנהל יחד עם שאר הצוות את חשבון <strong>${escapeHtml(params.orgName)}</strong> ב-Heali.`
          : `You've been invited to manage the <strong>${escapeHtml(params.orgName)}</strong> account on Heali together with the rest of the team.`}</p>
        <a href="${escapeHtml(params.joinLink)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "הצטרפות לחשבון" : "Join the account"}</a>
        <p style="margin-top:16px;">${he
          ? "אם אין לך עדיין חשבון Heali, הקישור יוביל אותך להרשמה מהירה."
          : "If you don't have a Heali account yet, the link will take you through a quick sign-up."}</p>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

/**
 * #48 — sent once when an employee is enrolled in a retainer plan, not on each
 * monthly load.
 *
 * Enrolment runs over a roster, so the caller should resolve languages with
 * `localesForEmails` rather than one lookup per employee.
 */
export function orgRetainerEnrollmentEmail(params: {
  fullName: string;
  orgName: string;
  amount: number;
  startDate: string;
  endDate: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  return {
    subject: he
      ? `${params.orgName} הגדירו לך הטבת Heali Monthly`
      : `${params.orgName} set up Heali Monthly for you`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "יש לך הטבת Heali Monthly" : "You have Heali Monthly"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.fullName)},` : `Hi ${escapeHtml(params.fullName)},`}</p>
        <p>${he
          ? `<strong>${escapeHtml(params.orgName)}</strong> הגדירו עבורך הטבת בריאות חודשית — Heali Monthly.`
          : `<strong>${escapeHtml(params.orgName)}</strong> has set up a monthly wellness benefit for you — Heali Monthly.`}</p>
        <p><strong>${he ? "סכום חודשי:" : "Monthly amount:"}</strong> ₪${escapeHtml(params.amount)}</p>
        <p><strong>${he ? "תחילה:" : "Starts:"}</strong> ${escapeHtml(params.startDate)}</p>
        <p><strong>${he ? "סיום:" : "Ends:"}</strong> ${escapeHtml(params.endDate)}</p>
        <p>${he
          ? "הקרדיט נטען לארנק שלך מדי חודש ונצבר במלואו. כל טעינה בתוקף לשנתיים ממועד ההקצאה, וניתן להשתמש בה בכל טיפול בפלטפורמה."
          : "The credit is loaded into your wallet every month and accumulates in full. Each top-up is valid for two years from when it was allocated and can be used for any session on the platform."}</p>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

export function practitionerRejectedEmail(params: {
  practitionerName: string;
  reason: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  return {
    subject: he ? "הפרופיל שלך לא אושר" : "Your profile wasn't approved",
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "הפרופיל לא אושר" : "Profile not approved"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.practitionerName)},` : `Hi ${escapeHtml(params.practitionerName)},`}</p>
        <p>${he ? "לצערנו, הפרופיל שלך לא אושר." : "Unfortunately, your profile was not approved."}</p>
        <p><strong>${he ? "סיבה:" : "Reason:"}</strong> ${escapeMultiline(params.reason)}</p>
        <p>${he ? "ניתן לפנות לתמיכה לבירור נוסף." : "You can contact support if you'd like more detail."}</p>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

/**
 * Tells the therapist an appointment was cancelled by the Heali team.
 *
 * The therapist's own cancellations and declines already have their own mail;
 * this one exists because the cancellation came from neither them nor the
 * patient, so it has to say who did it and why, and make clear the slot is free
 * again — that is the part they act on.
 */
export function practitionerBookingCanceledEmail(params: {
  practitionerName: string;
  patientName: string;
  /** ISO date of the cancelled appointment. */
  date: string;
  /** HH:MM. */
  time: string;
  reason: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  const when = new Date(params.date).toLocaleDateString(he ? "he-IL" : "en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return {
    subject: he ? "טיפול בוטל על ידי צוות Heali" : "A session was canceled by the Heali team",
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "הטיפול בוטל" : "The session was canceled"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.practitionerName)},` : `Hi ${escapeHtml(params.practitionerName)},`}</p>
        <p>${
          he
            ? `הטיפול עם ${escapeHtml(params.patientName)} בתאריך ${escapeHtml(when)} בשעה ${escapeHtml(params.time)} בוטל על ידי צוות Heali.`
            : `Your session with ${escapeHtml(params.patientName)} on ${escapeHtml(when)} at ${escapeHtml(params.time)} was canceled by the Heali team.`
        }</p>
        <p style="background:#f5f5f5;border-radius:8px;padding:12px;">
          <strong>${he ? "סיבת הביטול:" : "Reason:"}</strong> ${escapeMultiline(params.reason)}
        </p>
        <p>${
          he
            ? "המועד פנוי שוב ביומן שלך ואין צורך בפעולה מצדך."
            : "The slot is free again in your calendar and no action is needed from you."
        }</p>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

/**
 * Client, 2026-10-06 — the signed-out attendance flow. Nobody proved who they
 * were at the scan, so the patient is told their session was closed and how to
 * say otherwise. The therapist's payout rides on this record.
 */
export function attendanceRecordedPatientEmail(params: {
  patientName: string;
  practitionerName: string;
  domain: string;
  date: string;
  time: string;
  treatmentsUrl: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  const practitioner = escapeHtml(params.practitionerName);
  const domain = escapeHtml(params.domain);
  return {
    subject: he ? "הטיפול שלך סומן כהושלם" : "Your session was marked as completed",
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "הטיפול סומן כהושלם" : "Session marked as completed"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.patientName)},` : `Hi ${escapeHtml(params.patientName)},`}</p>
        <p>${he
          ? `הטיפול${domain ? ` ${domain}` : ""} אצל <strong>${practitioner}</strong> סומן כהושלם לאחר סריקת הקוד.`
          : `Your${domain ? ` ${domain}` : ""} session with <strong>${practitioner}</strong> was marked as completed after the code was scanned.`}</p>
        <p><strong>${he ? "תאריך:" : "Date:"}</strong> ${escapeHtml(params.date)}</p>
        <p><strong>${he ? "שעה:" : "Time:"}</strong> ${escapeHtml(params.time)}</p>
        <p>${he
          ? "אם הטיפול לא התקיים, השיבו למייל הזה ונטפל בכך."
          : "If the session didn't take place, reply to this email and we'll sort it out."}</p>
        <a href="${escapeHtml(params.treatmentsUrl)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "לטיפולים שלי" : "My treatments"}</a>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

/**
 * Client notes 2026-10-25 — a signed-out patient scanned the therapist's
 * printed card and typed the email or phone on their account. This goes to the
 * account's own address with the booking's single-use confirmation link, so
 * only the inbox owner can close the session.
 */
export function attendanceLinkEmail(params: {
  patientName: string;
  practitionerName: string;
  date: string;
  time: string;
  attendUrl: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  const practitioner = escapeHtml(params.practitionerName);
  const subject = he ? "אישור הטיפול שלך ב-Heali" : "Confirm your Heali session";
  const text = he
    ? `שלום ${params.patientName},\n\nלאישור הטיפול אצל ${params.practitionerName} (${params.date}, ${params.time}) יש לפתוח את הקישור:\n${params.attendUrl}\n\nאם לא סרקת קוד אצל מטפל/ת, אפשר להתעלם מהמייל הזה.\n\nצוות Heali`
    : `Hi ${params.patientName},\n\nTo confirm your session with ${params.practitionerName} (${params.date}, ${params.time}), open this link:\n${params.attendUrl}\n\nIf you didn't scan a therapist's code, you can ignore this email.\n\nThe Heali team`;
  return {
    subject,
    text,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "אישור הגעה לטיפול" : "Confirm your session"}</h1>
        <p>${he ? `שלום ${escapeHtml(params.patientName)},` : `Hi ${escapeHtml(params.patientName)},`}</p>
        <p>${he
          ? `לאישור הטיפול אצל <strong>${practitioner}</strong> יש ללחוץ על הכפתור. אחרי האישור אפשר גם לדרג את הטיפול.`
          : `Tap the button to confirm your session with <strong>${practitioner}</strong>. Once it's confirmed you can rate it too.`}</p>
        <p><strong>${he ? "תאריך:" : "Date:"}</strong> ${escapeHtml(params.date)}</p>
        <p><strong>${he ? "שעה:" : "Time:"}</strong> ${escapeHtml(params.time)}</p>
        <a href="${escapeHtml(params.attendUrl)}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "אישור הטיפול" : "Confirm the session"}</a>
        <p style="color:#9f9f9f;margin-top:24px;font-size:13px;">${he
          ? "אם לא סרקת קוד אצל מטפל/ת, אפשר להתעלם מהמייל הזה."
          : "If you didn't scan a therapist's code, you can ignore this email."}</p>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}
