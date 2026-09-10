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
 * TODO: Replace with React Email components when Resend credentials available.
 */

import { emailDirection } from "@/lib/email/locale";
import type { Locale } from "@/i18n/request";

export function bookingConfirmedEmail(params: {
  patientName: string;
  practitionerName: string;
  domain: string;
  date: string;
  time: string;
  calendarLink: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  return {
    subject: he
      ? `אישור טיפול — ${params.domain} עם ${params.practitionerName}`
      : `Booking confirmed — ${params.domain} with ${params.practitionerName}`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "הטיפול שלך אושר!" : "Your session is confirmed"}</h1>
        <p>${he ? `שלום ${params.patientName},` : `Hi ${params.patientName},`}</p>
        <p>${he
          ? `הטיפול שלך עם <strong>${params.practitionerName}</strong> אושר.`
          : `Your session with <strong>${params.practitionerName}</strong> has been confirmed.`}</p>
        <p><strong>${he ? "סוג טיפול:" : "Treatment:"}</strong> ${params.domain}</p>
        <p><strong>${he ? "תאריך:" : "Date:"}</strong> ${params.date}</p>
        <p><strong>${he ? "שעה:" : "Time:"}</strong> ${params.time}</p>
        <a href="${params.calendarLink}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "הוסף ליומן Google" : "Add to Google Calendar"}</a>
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
        <p>${he ? `שלום ${params.patientName},` : `Hi ${params.patientName},`}</p>
        <p>${he
          ? `לצערנו, הטיפול עם ${params.practitionerName} לא אושר.`
          : `Unfortunately, your session with ${params.practitionerName} was not accepted.`}</p>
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
        <p>${he ? `שלום ${params.patientName},` : `Hi ${params.patientName},`}</p>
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
        <p>${he ? `שלום ${params.practitionerName},` : `Hi ${params.practitionerName},`}</p>
        <p>${he
          ? `<strong>${params.reviewerName}</strong> השאיר/ה לך דירוג חדש:`
          : `<strong>${params.reviewerName}</strong> left you a new rating:`}</p>
        <p style="font-size:28px;font-weight:bold;color:#13D464;margin:16px 0;">${params.rating}/5 ⭐</p>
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
        <p>${he ? `שלום ${params.patientName},` : `Hi ${params.patientName},`}</p>
        <p>${he
          ? `מקווים שנהנית מהטיפול עם ${params.practitionerName}!`
          : `We hope you enjoyed your session with ${params.practitionerName}.`}</p>
        <p>${he ? "נשמח אם תדרג/י את החוויה:" : "It takes a minute to rate the experience:"}</p>
        <a href="${params.surveyUrl}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "דרג/י את הטיפול" : "Rate your session"}</a>
        <p style="color:#9f9f9f;margin-top:24px;">${he ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
  };
}

export function practitionerNewBookingEmail(params: {
  practitionerName: string;
  patientName: string;
  domain: string;
  date: string;
  time: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  return {
    subject: he ? "טיפול חדש ממתין לאישורך" : "New booking waiting for your approval",
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "טיפול חדש!" : "New booking"}</h1>
        <p>${he ? `שלום ${params.practitionerName},` : `Hi ${params.practitionerName},`}</p>
        <p>${he
          ? `<strong>${params.patientName}</strong> הזמין/ה טיפול ${params.domain}.`
          : `<strong>${params.patientName}</strong> booked a ${params.domain} session with you.`}</p>
        <p><strong>${he ? "תאריך:" : "Date:"}</strong> ${params.date}</p>
        <p><strong>${he ? "שעה:" : "Time:"}</strong> ${params.time}</p>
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
  return {
    subject: he
      ? `תזכורת: טיפול ממתין לאישורך — ${params.date} ${params.time}`
      : `Reminder: a booking is waiting for your approval — ${params.date} ${params.time}`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "טיפול ממתין לאישורך" : "A booking is waiting for you"}</h1>
        <p>${he ? `שלום ${params.practitionerName},` : `Hi ${params.practitionerName},`}</p>
        <p>${he
          ? `<strong>${params.patientName}</strong> ממתין/ה ${waited} לאישור הטיפול${params.domain ? ` (${params.domain})` : ""}.`
          : `<strong>${params.patientName}</strong> has been waiting ${waited} for you to approve their${params.domain ? ` ${params.domain}` : ""} session.`}</p>
        <p><strong>${he ? "תאריך:" : "Date:"}</strong> ${params.date}</p>
        <p><strong>${he ? "שעה:" : "Time:"}</strong> ${params.time}</p>
        <p>${he
          ? "הטיפול לא מאושר עד שתאשר/י אותו, והמטופל/ת ממתין/ה לתשובה. נא לאשר או לדחות בהקדם."
          : "The session isn't confirmed until you approve it, and your patient is waiting to hear back. Please approve or decline it soon."}</p>
        <a href="${params.dashboardUrl}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "לאישור הטיפול" : "Review the booking"}</a>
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
  return {
    subject: he
      ? `טיפול לא אושר על ידי המטפל — ${params.practitionerName}, ${params.date} ${params.time}`
      : `Booking not approved by the therapist — ${params.practitionerName}, ${params.date} ${params.time}`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "טיפול ממתין לאישור המטפל" : "A booking is still awaiting the therapist"}</h1>
        <p>${he
          ? `<strong>${params.practitionerName}</strong> עדיין לא אישר/ה את הטיפול של <strong>${params.patientName}</strong>${params.domain ? ` (${params.domain})` : ""} — ממתין ${waited}.`
          : `<strong>${params.practitionerName}</strong> still hasn't approved <strong>${params.patientName}</strong>'s${params.domain ? ` ${params.domain}` : ""} session — waiting ${waited}.`}</p>
        <p><strong>${he ? "מועד הטיפול:" : "Session:"}</strong> ${params.date} ${params.time}</p>
        <p>${he
          ? "המטפל/ת קיבל/ה תזכורת. כדאי ליצור קשר עם המטפל/ת או עם המטופל/ת."
          : "The therapist has been reminded. You may want to contact them, or the patient."}</p>
        <a href="${params.adminUrl}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "למסך הטיפולים" : "Open treatments"}</a>
        <p style="color:#9f9f9f;margin-top:24px;">Heali</p>
      </div>
    `,
  };
}

export function practitionerApprovedEmail(params: {
  practitionerName: string;
  qrPngDataUrl: string;
  scanUrl: string;
  changedFieldLabels?: string[];
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  const changes = params.changedFieldLabels ?? [];
  const statusBlock = changes.length === 0
    ? `<p style="font-size:16px;color:#21544E;font-weight:600;">${he ? "אושרת!" : "You're approved!"}</p>`
    : `
      <p style="font-size:16px;color:#21544E;font-weight:600;margin-bottom:6px;">${he ? "אושרת עם עדכונים" : "Approved, with edits"}</p>
      <p style="margin:0 0 6px;">${he ? "השדות הבאים עודכנו על ידי הצוות:" : "Our team updated the following fields:"}</p>
      <ul style="margin:0 0 12px;padding-inline-start:18px;">
        ${changes.map((f) => `<li>${f}</li>`).join("")}
      </ul>`;

  return {
    subject: changes.length === 0
      ? (he ? "הפרופיל שלך אושר!" : "Your profile is approved!")
      : (he ? "הפרופיל שלך אושר — בוצעו עדכונים" : "Your profile is approved — with edits"),
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "ברוך/ה הבא/ה ל-Heali!" : "Welcome to Heali!"}</h1>
        <p>${he ? `שלום ${params.practitionerName},` : `Hi ${params.practitionerName},`}</p>
        ${statusBlock}
        <p>${he
          ? "הפרופיל שלך גלוי למטופלים. הדפס את ה-QR שלהלן והצג בקליניקה — מטופלים סורקים אותו בסיום הטיפול."
          : "Your profile is now visible to patients. Print the QR code below and display it in your clinic — patients scan it at the end of a session."}</p>
        <div style="text-align:center;margin:24px 0;padding:24px;border:2px solid #21544E;border-radius:12px;">
          <img src="${params.qrPngDataUrl}" alt="QR Code" style="width:240px;height:240px;" />
          <div style="font-size:12px;color:#666;margin-top:12px;word-break:break-all;">${params.scanUrl}</div>
        </div>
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
  const escape = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return {
    subject: he ? `יצירת קשר — ${params.name}` : `Contact form — ${params.name}`,
    replyTo: params.email,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "פנייה חדשה דרך טופס יצירת קשר" : "New contact form submission"}</h1>
        <p><strong>${he ? "שם:" : "Name:"}</strong> ${escape(params.name)}</p>
        <p><strong>${he ? "טלפון:" : "Phone:"}</strong> ${escape(params.phone)}</p>
        <p><strong>${he ? "אימייל:" : "Email:"}</strong> ${escape(params.email)}</p>
        <p><strong>${he ? "הודעה:" : "Message:"}</strong></p>
        <div style="white-space: pre-wrap; padding: 12px; background: #f9f9f9; border-radius: 8px;">${escape(params.message)}</div>
      </div>
    `,
  };
}

// Sent when the practitioner ticks the agreement checkbox at the end of
// onboarding — gives them a copy of what they agreed to. The body here is the
// same placeholder text rendered on the agreement step; swap in the legal
// version when client copy is ready.
export function practitionerAgreementCopyEmail(params: {
  practitionerName: string;
  signedAt: string;
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  return {
    subject: he ? "עותק של הסכם המטפל בהילי" : "Your copy of the Heali therapist agreement",
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto; line-height: 1.6;">
        <h1 style="color: #21544E;">${he ? "הסכם מטפל — עותק" : "Therapist agreement — your copy"}</h1>
        <p>${he ? `שלום ${params.practitionerName},` : `Hi ${params.practitionerName},`}</p>
        <p>${he
          ? `זהו עותק של ההסכם שאישרת בתאריך <strong>${params.signedAt}</strong>.`
          : `This is a copy of the agreement you accepted on <strong>${params.signedAt}</strong>.`}</p>

        <h3 style="color: #21544E; margin-top: 24px;">${he ? "הסכם שימוש למטפלים בפלטפורמת Heali" : "Terms of use for therapists on the Heali platform"}</h3>
        <p>${he
          ? "הסכם זה מסדיר את תנאי השימוש שלך כמטפל/ת בפלטפורמת Heali. באישורך, אתה מסכים לתנאים הבאים:"
          : "This agreement sets out the terms of your use of the Heali platform as a therapist. By accepting it, you agree to the following:"}</p>
        <p><strong>${he ? "1. זמינות:" : "1. Availability:"}</strong> ${he
          ? "אתה מתחייב לעדכן את לוח הזמנים שלך באופן שוטף ולהגיב לבקשות תורים תוך 24 שעות."
          : "You will keep your schedule up to date and respond to booking requests within 24 hours."}</p>
        <p><strong>${he ? "2. מקצועיות:" : "2. Professionalism:"}</strong> ${he
          ? "אתה מתחייב לספק שירות מקצועי ואיכותי לכל מטופל/ת."
          : "You will provide every patient with professional, high-quality care."}</p>
        <p><strong>${he ? "3. ביטולים:" : "3. Cancellations:"}</strong> ${he
          ? "ביטול טיפול חייב להתבצע לפחות 24 שעות מראש."
          : "A session must be canceled at least 24 hours in advance."}</p>
        <p><strong>${he ? "4. תשלומים:" : "4. Payments:"}</strong> ${he
          ? "התשלומים יועברו אליך בהתאם למדיניות התשלומים של הפלטפורמה."
          : "Payments are transferred to you in line with the platform's payment policy."}</p>
        <p><strong>${he ? "5. תוכן:" : "5. Content:"}</strong> ${he
          ? "אתה אחראי לדיוק המידע בפרופיל שלך, כולל תעודות, ניסיון, ותיאור השירותים."
          : "You are responsible for the accuracy of the information on your profile, including certifications, experience and service descriptions."}</p>
        <p style="font-style: italic; color: #666; font-size: 13px;">${he
          ? "* הסכם מלא יפורסם בקרוב. זהו טקסט מקום (placeholder)."
          : "* The full agreement will be published shortly. This is placeholder text."}</p>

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
  locale?: Locale;
}) {
  const he = params.locale !== "en";
  return {
    subject: he
      ? `${params.orgName} שלחו לך מתנה ב-Heali`
      : `${params.orgName} sent you a gift on Heali`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "קיבלת מתנה 🎁" : "You've received a gift 🎁"}</h1>
        <p>${he ? `שלום ${params.fullName},` : `Hi ${params.fullName},`}</p>
        <p>${he
          ? `<strong>${params.orgName}</strong> שלחו לך מתנת בריאות ב-Heali.`
          : `<strong>${params.orgName}</strong> sent you a wellness gift on Heali.`}</p>
        <p><strong>${he ? "סוג המתנה:" : "Gift:"}</strong> ${params.packageLabel}</p>
        <p><strong>${he ? "שווי:" : "Value:"}</strong> ₪${params.amount}</p>
        <a href="${params.claimLink}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "קבלת המתנה" : "Claim your gift"}</a>
        <p style="margin-top:16px;">${he
          ? "הקרדיט ייטען לארנק שלך, ותוכל/י לקבוע טיפול אצל כל מטפל בפלטפורמה."
          : "The credit is loaded into your wallet, and you can book a session with any therapist on the platform."}</p>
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
          ? `הוזמנת לנהל יחד עם שאר הצוות את חשבון <strong>${params.orgName}</strong> ב-Heali.`
          : `You've been invited to manage the <strong>${params.orgName}</strong> account on Heali together with the rest of the team.`}</p>
        <a href="${params.joinLink}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${he ? "הצטרפות לחשבון" : "Join the account"}</a>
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
      ? `${params.orgName} הגדירו לך הטבת בריאות חודשית ב-Heali`
      : `${params.orgName} set up a monthly wellness benefit for you on Heali`,
    html: `
      <div dir="${emailDirection(params.locale ?? "he")}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #21544E;">${he ? "יש לך הטבה חודשית" : "You have a monthly benefit"}</h1>
        <p>${he ? `שלום ${params.fullName},` : `Hi ${params.fullName},`}</p>
        <p>${he
          ? `<strong>${params.orgName}</strong> הגדירו עבורך הטבת בריאות חודשית ב-Heali.`
          : `<strong>${params.orgName}</strong> has set up a monthly wellness benefit for you on Heali.`}</p>
        <p><strong>${he ? "סכום חודשי:" : "Monthly amount:"}</strong> ₪${params.amount}</p>
        <p><strong>${he ? "תחילה:" : "Starts:"}</strong> ${params.startDate}</p>
        <p><strong>${he ? "סיום:" : "Ends:"}</strong> ${params.endDate}</p>
        <p>${he
          ? "הקרדיט נטען לארנק שלך מדי חודש, נצבר ללא תפוגה, וניתן לשימוש בכל טיפול בפלטפורמה."
          : "The credit is loaded into your wallet every month, rolls over with no expiry, and can be used for any session on the platform."}</p>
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
        <p>${he ? `שלום ${params.practitionerName},` : `Hi ${params.practitionerName},`}</p>
        <p>${he ? "לצערנו, הפרופיל שלך לא אושר." : "Unfortunately, your profile was not approved."}</p>
        <p><strong>${he ? "סיבה:" : "Reason:"}</strong> ${params.reason}</p>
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
        <p>${he ? `שלום ${params.practitionerName},` : `Hi ${params.practitionerName},`}</p>
        <p>${
          he
            ? `הטיפול עם ${params.patientName} בתאריך ${when} בשעה ${params.time} בוטל על ידי צוות Heali.`
            : `Your session with ${params.patientName} on ${when} at ${params.time} was canceled by the Heali team.`
        }</p>
        <p style="background:#f5f5f5;border-radius:8px;padding:12px;">
          <strong>${he ? "סיבת הביטול:" : "Reason:"}</strong> ${params.reason}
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
