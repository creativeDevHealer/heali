/**
 * B2B automated emails — notes #77–#93.
 *
 * Every template returns `{ subject, html }` like the rest of the email layer.
 * Each one names the note it satisfies, because most of these fire from
 * scheduled jobs where the reason for the message isn't obvious at the call
 * site.
 *
 * Language — patient note P3 / therapist note T1. These fire from scheduled
 * jobs and address people who may not be signed in, so there is no request to
 * read a locale cookie from: the caller resolves the recipient's stored
 * preference (`lib/email/locale.ts`) and passes it in. `locale` is optional and
 * falls back to Hebrew, which is both the product default and the right answer
 * for a recipient we know nothing about.
 */

import { emailDirection, type Locale } from "@/lib/email/locale";

/** Wrapper direction follows the language — an English mail laid out RTL reads worse than an untranslated one. */
function shellOpen(locale: Locale) {
  return `<div dir="${emailDirection(locale)}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">`;
}

function signOff(locale: Locale) {
  return `<p style="color:#9f9f9f;margin-top:24px;">${
    locale === "en" ? "The Heali team" : "צוות Heali"
  }</p></div>`;
}

function cta(href: string, label: string) {
  return `<a href="${href}" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${label}</a>`;
}

/** #77 — sent to every new org account, whatever they do next. */
export function orgWelcomeEmail(params: {
  orgName: string;
  dashboardLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  return {
    subject: he
      ? `${params.orgName} — החשבון העסקי שלכם ב-Heali מוכן`
      : `${params.orgName} — your Heali business account is ready`,
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${he ? "ברוכים הבאים ל-Heali" : "Welcome to Heali"}</h1>
      <p>${
        he
          ? `חשבון הארגון של <strong>${params.orgName}</strong> נפתח בהצלחה.`
          : `The organisation account for <strong>${params.orgName}</strong> is now open.`
      }</p>
      <p>${he ? "שני צעדים כדי להתחיל:" : "Two steps to get started:"}</p>
      <ol>
        <li>${
          he
            ? "<strong>הוספת עובדים</strong> — דרך ״ניהול עובדים״, ידנית או בהעלאת קובץ CSV לפי התבנית שבמסך."
            : "<strong>Add your employees</strong> — from “Manage employees”, one at a time or by uploading a CSV using the template on that screen."
        }</li>
        <li>${
          he
            ? "<strong>שליחת Heali Gifts או הפעלת Heali Monthly</strong> — בכפתור ״שליחת Heali Gifts״ שבראש הדשבורד, או במסך Heali Monthly להטבה חודשית מתחדשת."
            : "<strong>Send Heali Gifts or start Heali Monthly</strong> — with the “Send Heali Gifts” button at the top of the dashboard, or from the Heali Monthly screen for a recurring monthly benefit."
        }</li>
      </ol>
      ${cta(params.dashboardLink, he ? "לדשבורד" : "Go to the dashboard")}
    ${signOff(locale)}`,
  };
}

/** #78 — three days in, roster still empty and nothing sent. */
export function orgNoEmployeesNudgeEmail(params: {
  orgName: string;
  dashboardLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  return {
    subject: he ? "הצעד הבא: העלאת רשימת העובדים" : "Next step: upload your employee list",
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${he ? "נשאר צעד אחד" : "One step to go"}</h1>
      <p>${
        he
          ? `חשבון <strong>${params.orgName}</strong> מוכן, אבל עדיין לא הוספתם עובדים.`
          : `The <strong>${params.orgName}</strong> account is ready, but no employees have been added yet.`
      }</p>
      <p>${
        he
          ? "אפשר להעלות את כל הרשימה בבת אחת: בעמוד ״ניהול עובדים״ יש תבנית CSV מוכנה עם העמודות הנדרשות — שם מלא, מייל, מחלקה ותאריך תחילת עבודה."
          : "You can upload the whole list in one go: the “Manage employees” page has a ready-made CSV template with the columns we need — full name, email, department and start date."
      }</p>
      ${cta(`${params.dashboardLink}/employees`, he ? "הוספת עובדים" : "Add employees")}
    ${signOff(locale)}`,
  };
}

/**
 * #79 — a declined monthly charge. Urgent by design: employee credit is paused
 * until it clears, and the email says so rather than leaving HR to find out
 * from a confused employee.
 */
export function orgRetainerChargeFailedEmail(params: {
  orgName: string;
  planNames: string[];
  amount: number;
  billingLink: string;
  isEscalation?: boolean;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  return {
    subject: he
      ? params.isEscalation
        ? "דחוף: החיוב של Heali Monthly עדיין לא בוצע — ההטבה לעובדים מושהית"
        : "החיוב של Heali Monthly נכשל — נדרש עדכון אמצעי תשלום"
      : params.isEscalation
        ? "Urgent: Heali Monthly charge still unpaid — employee benefit paused"
        : "Heali Monthly charge failed — please update your payment method",
    html: `${shellOpen(locale)}
      <h1 style="color: #E70202;">${
        he
          ? params.isEscalation
            ? "ההטבה עדיין מושהית"
            : "החיוב החודשי נכשל"
          : params.isEscalation
            ? "The benefit is still paused"
            : "The monthly charge failed"
      }</h1>
      <p>${
        he
          ? `לא הצלחנו לחייב את הכרטיס השמור בחשבון <strong>${params.orgName}</strong> על סך ₪${params.amount}.`
          : `We couldn't charge ₪${params.amount} to the card saved on the <strong>${params.orgName}</strong> account.`
      }</p>
      <p><strong>${he ? "תכניות Heali Monthly מושפעות:" : "Heali Monthly plans affected:"}</strong> ${params.planNames.join(", ")}</p>
      <p>${
        he
          ? "העובדים המשויכים לתכניות אלה <strong>לא יקבלו את הטעינה החודשית</strong> עד להסדרת התשלום. קרדיט שכבר נצבר בארנק שלהם אינו מושפע."
          : "Employees on these plans <strong>will not receive their monthly top-up</strong> until the payment goes through. Credit already in their wallets is unaffected."
      }</p>
      ${cta(params.billingLink, he ? "עדכון אמצעי תשלום" : "Update payment method")}
    ${signOff(locale)}`,
  };
}

/** #80 — nothing sent in 30 days, gift or retainer. */
export function orgDormantEmail(params: {
  orgName: string;
  sendLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  return {
    subject: he
      ? "חודש בלי Heali Gifts — כמה דקות וזה חוזר לפעול"
      : "A month without Heali Gifts — a few minutes is all it takes",
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${
        he ? "מזמן לא שלחתם Heali Gifts" : "It has been a while since you last sent Heali Gifts"
      }</h1>
      <p>${
        he
          ? `בחודש האחרון לא נשלחו Heali Gifts מחשבון <strong>${params.orgName}</strong>.`
          : `No Heali Gifts have been sent from the <strong>${params.orgName}</strong> account in the past month.`
      }</p>
      <p>${
        he
          ? "שליחה לקבוצת עובדים לוקחת פחות מחמש דקות: בוחרים עובדים, בוחרים סוג הטבה וסכום, ומשלמים. הקרדיט מגיע לארנק שלהם והם קובעים טיפול בעצמם."
          : "Sending to a group of employees takes under five minutes: pick the employees, choose a benefit type and an amount, and pay. The credit lands in their wallets and they book a session themselves."
      }</p>
      ${cta(params.sendLink, he ? "שליחת Heali Gifts" : "Send Heali Gifts")}
    ${signOff(locale)}`,
  };
}

export interface EventReminderEmployee {
  fullName: string;
  date: string;
}

/**
 * #81 / #88 / #89 — one template for every event type, because the message is
 * identical apart from the noun and the wizard filter it deep-links to.
 *
 * `eventLabel` is admin-authored data, not a UI string, so it is passed through
 * verbatim in both languages.
 */
export function orgEventReminderEmail(params: {
  eventLabel: string;
  employees: EventReminderEmployee[];
  wizardLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const rows = params.employees
    .map((employee) => `<li>${employee.fullName} — ${employee.date}</li>`)
    .join("");
  return {
    subject: he
      ? `${params.eventLabel} מתקרב לעובדים שלכם`
      : `${params.eventLabel} coming up for your employees`,
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${
        he ? `${params.eventLabel} בשבוע הקרוב` : `${params.eventLabel} in the week ahead`
      }</h1>
      <p>${
        he
          ? `לעובדים הבאים מתקרב ${params.eventLabel}:`
          : `The following employees have a ${params.eventLabel} coming up:`
      }</p>
      <ul>${rows}</ul>
      <p>${
        he
          ? "הקישור פותח את אשף השליחה כשהם כבר מסומנים."
          : "The link opens the send wizard with them already selected."
      }</p>
      ${cta(params.wizardLink, he ? "שליחת Heali Gifts" : "Send Heali Gifts")}
    ${signOff(locale)}`,
  };
}

/** #84 / #85 — invoice notice for a gift payment or a monthly retainer charge. */
export function orgInvoiceEmail(params: {
  orgName: string;
  description: string;
  amount: number;
  invoiceLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  return {
    subject: he ? `חשבונית מ-Heali — ₪${params.amount}` : `Invoice from Heali — ₪${params.amount}`,
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${he ? "חשבונית" : "Invoice"}</h1>
      <p>${he ? "לכבוד" : "To"} <strong>${params.orgName}</strong>,</p>
      <p><strong>${he ? "פירוט:" : "Details:"}</strong> ${params.description}</p>
      <p><strong>${he ? "סכום:" : "Amount:"}</strong> ₪${params.amount}</p>
      ${cta(params.invoiceLink, he ? "צפייה בחשבונית" : "View invoice")}
    ${signOff(locale)}`,
  };
}

/**
 * #87 — the employee's monthly load is stopping, either because they were
 * removed from a plan or the whole plan was cancelled early.
 */
export function employeeRetainerStoppedEmail(params: {
  fullName: string;
  orgName: string;
  reason: "removed" | "plan_cancelled";
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  return {
    subject: he ? "הטבת Heali Monthly שלך מסתיימת" : "Your Heali Monthly benefit is ending",
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${
        he ? "הטבת Heali Monthly מסתיימת" : "Your Heali Monthly benefit is ending"
      }</h1>
      <p>${he ? `שלום ${params.fullName},` : `Hello ${params.fullName},`}</p>
      <p>${
        he
          ? params.reason === "removed"
            ? `הטבת Heali Monthly שהוגדרה עבורך על ידי ${params.orgName} תיפסק מהחודש הבא.`
            : `${params.orgName} סיימו את תכנית Heali Monthly, ולכן לא תתבצע טעינה נוספת מהחודש הבא.`
          : params.reason === "removed"
            ? `The Heali Monthly benefit set up for you by ${params.orgName} will stop from next month.`
            : `${params.orgName} has ended its Heali Monthly plan, so there will be no further top-up from next month.`
      }</p>
      <p>${
        he
          ? "<strong>הקרדיט שכבר נצבר בארנק שלך נשאר שלך</strong> וניתן להשתמש בו בכל טיפול, עד שנתיים ממועד ההקצאה."
          : "<strong>The credit already in your wallet stays yours</strong> and can be used for any session for two years from when it was allocated."
      }</p>
    ${signOff(locale)}`,
  };
}

/** #90 — HR-facing warning before a plan runs out. */
export function orgRetainerEndingEmail(params: {
  orgName: string;
  planName: string;
  endDate: string;
  employees: number;
  amount: number;
  retainerLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  return {
    subject: he
      ? `תכנית Heali Monthly ״${params.planName}״ מסתיימת בקרוב`
      : `Heali Monthly plan “${params.planName}” is ending soon`,
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${he ? "התכנית מסתיימת בקרוב" : "The plan is ending soon"}</h1>
      <p>${
        he
          ? `תכנית Heali Monthly <strong>${params.planName}</strong> של ${params.orgName} מסתיימת בתאריך ${params.endDate}.`
          : `The Heali Monthly plan <strong>${params.planName}</strong> for ${params.orgName} ends on ${params.endDate}.`
      }</p>
      <p><strong>${he ? "עובדים מוגדרים:" : "Employees enrolled:"}</strong> ${params.employees}</p>
      <p><strong>${
        he ? "סכום חודשי לעובד:" : "Monthly amount per employee:"
      }</strong> ₪${params.amount}</p>
      <p>${
        he
          ? "בתאריך הסיום החיוב נעצר אוטומטית ולא תתבצע טעינה נוספת. אפשר להאריך את התכנית מהדשבורד."
          : "Billing stops automatically on that date and no further top-up will be made. You can extend the plan from the dashboard."
      }</p>
      ${cta(params.retainerLink, he ? "הארכת התכנית" : "Extend the plan")}
    ${signOff(locale)}`,
  };
}

/** #91 — internal notice so the Heali team can follow up on a new account. */
export function adminNewOrgEmail(params: {
  legalName: string;
  tradeName: string | null;
  contactEmail: string;
  industry: string | null;
  employeeCount: number | null;
  registeredAt: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  return {
    subject: he
      ? `ארגון חדש נרשם: ${params.tradeName || params.legalName}`
      : `New organisation registered: ${params.tradeName || params.legalName}`,
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${he ? "ארגון חדש" : "New organisation"}</h1>
      <p><strong>${he ? "שם:" : "Name:"}</strong> ${params.legalName}${
        params.tradeName ? ` (${params.tradeName})` : ""
      }</p>
      <p><strong>${he ? "מייל:" : "Email:"}</strong> ${params.contactEmail}</p>
      <p><strong>${he ? "תחום:" : "Industry:"}</strong> ${params.industry ?? "—"}</p>
      <p><strong>${he ? "מספר עובדים:" : "Employees:"}</strong> ${params.employeeCount ?? "—"}</p>
      <p><strong>${he ? "נרשם:" : "Registered:"}</strong> ${params.registeredAt}</p>
    ${signOff(locale)}`,
  };
}

/** Every field below was typed into a public form, so none of it is trusted as markup. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Client notes 2026-10-19 — someone asked for an intro meeting on the business
 * landing page. Internal, so the team can call back while the lead is warm.
 */
export function adminMeetingRequestEmail(params: {
  fullName: string;
  companyName: string;
  email: string;
  phone: string;
  teamSize: string;
  message: string | null;
  requestedAt: string;
  link: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  const row = (label: string, value: string) =>
    `<p><strong>${label}</strong> ${escapeHtml(value)}</p>`;
  return {
    subject: he
      ? `בקשה לפגישת היכרות: ${params.companyName}`
      : `Intro meeting request: ${params.companyName}`,
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${he ? "בקשה לפגישת היכרות" : "Intro meeting request"}</h1>
      ${row(he ? "שם:" : "Name:", params.fullName)}
      ${row(he ? "חברה:" : "Company:", params.companyName)}
      ${row(he ? "מייל:" : "Email:", params.email)}
      ${row(he ? "טלפון:" : "Phone:", params.phone)}
      ${row(he ? "מספר עובדים:" : "Employees:", params.teamSize)}
      ${params.message ? row(he ? "הודעה:" : "Message:", params.message) : ""}
      ${row(he ? "התקבלה:" : "Received:", params.requestedAt)}
      ${cta(params.link, he ? "לכל הבקשות" : "All requests")}
    ${signOff(locale)}`,
  };
}

/** #92.1 — one-time gift credit nearly used up, with nothing more coming. */
export function employeeCreditLowEmail(params: {
  fullName: string;
  balance: number;
  discoveryLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  return {
    subject: he ? "הקרדיט שלך כמעט נגמר" : "Your credit is almost used up",
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${he ? "נשאר מעט קרדיט" : "A little credit left"}</h1>
      <p>${he ? `שלום ${params.fullName},` : `Hello ${params.fullName},`}</p>
      <p>${
        he
          ? `בארנק שלך נותרו ₪${params.balance} מהטבת Heali Gifts שקיבלת.`
          : `You have ₪${params.balance} left in your wallet from the Heali Gifts benefit you received.`
      }</p>
      <p>${
        he
          ? "אפשר להשתמש ביתרה בטיפול הבא, ואם תרצו להמשיך גם אחריה — אפשר לקבוע ולשלם ישירות דרך Heali."
          : "You can put the balance towards your next session, and if you would like to carry on after that, you can book and pay directly through Heali."
      }</p>
      ${cta(params.discoveryLink, he ? "מציאת מטפל" : "Find a therapist")}
    ${signOff(locale)}`,
  };
}

/** #92.2 — the plan itself is ending; unrelated to how much is left. */
export function employeeRetainerEndingEmail(params: {
  fullName: string;
  orgName: string;
  endDate: string;
  discoveryLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  return {
    subject: he ? "הטעינה החודשית של Heali Monthly מסתיימת בקרוב" : "Your Heali Monthly top-up is ending soon",
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${
        he ? "הטעינה החודשית מסתיימת" : "Your monthly top-up is ending"
      }</h1>
      <p>${he ? `שלום ${params.fullName},` : `Hello ${params.fullName},`}</p>
      <p>${
        he
          ? `הטבת Heali Monthly שהגדירו עבורך ב-${params.orgName} מסתיימת בתאריך ${params.endDate}, ולאחריה לא תתבצע טעינה נוספת.`
          : `The Heali Monthly benefit set up for you at ${params.orgName} ends on ${params.endDate}, and no further top-up will be made after that.`
      }</p>
      <p>${
        he
          ? "הקרדיט שנצבר בארנק נשאר שלך, בתוקף לשנתיים ממועד ההקצאה."
          : "The credit already in your wallet stays yours, valid for two years from when it was allocated."
      }</p>
      ${cta(params.discoveryLink, he ? "מציאת מטפל" : "Find a therapist")}
    ${signOff(locale)}`,
  };
}

/** #93 — credit received, nothing booked. Repeats monthly while unused. */
export function employeeUnusedCreditEmail(params: {
  fullName: string;
  balance: number;
  discoveryLink: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const he = locale !== "en";
  return {
    subject: he ? "יש לך קרדיט שמחכה" : "You have credit waiting",
    html: `${shellOpen(locale)}
      <h1 style="color: #21544E;">${he ? "הקרדיט שלך מחכה" : "Your credit is waiting"}</h1>
      <p>${he ? `שלום ${params.fullName},` : `Hello ${params.fullName},`}</p>
      <p>${
        he
          ? `בארנק שלך ₪${params.balance} שעדיין לא נוצלו.`
          : `There is ₪${params.balance} in your wallet that has not been used yet.`
      }</p>
      <p>${
        he
          ? "אפשר לבחור מטפל לפי תחום, אזור ושעות פנויות — ולקבוע טיפול בכמה קליקים."
          : "You can choose a therapist by field, area and available hours — and book a session in a few clicks."
      }</p>
      ${cta(params.discoveryLink, he ? "מציאת מטפל" : "Find a therapist")}
    ${signOff(locale)}`,
  };
}
