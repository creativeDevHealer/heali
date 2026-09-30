/**
 * Booking lifecycle emails — the client's Terms of Use §5, §10 and Therapist
 * Agreement §4, §8 (16.09.2026): a request that lapses unanswered, a late
 * cancellation, a therapist cancelling a confirmed session, and the reminders
 * that run before a request lapses.
 *
 * Same shape as `lib/email/templates.ts` — each template returns a subject and
 * an HTML body, in the recipient's stored language. The wording, though, comes
 * from the `bookingLifecycle.email` messages rather than inline strings, so it
 * is edited in one place with the rest of the UI copy. A job at 03:00 has no
 * request to resolve a language from, so the messages are loaded for the locale
 * the caller passes rather than through `getTranslations`, which follows the
 * request's cookie.
 *
 * Everything a person typed or named — names, cities, a cancellation reason —
 * is HTML-escaped before it goes into the body.
 */

import { createTranslator, type AbstractIntlMessages } from "next-intl";
import { emailDirection, type Locale } from "@/lib/email/locale";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type EmailT = (key: string, values?: Record<string, string | number>) => string;

async function emailTranslator(locale: Locale): Promise<EmailT> {
  const messages = (await import(`../../messages/${locale}.json`)).default as AbstractIntlMessages;
  // The message catalogue isn't typed in this project, so the translator's
  // key type collapses; it is used through a plain string signature instead.
  const translate = createTranslator({ locale, messages }) as unknown as EmailT;
  return (key, values) => translate(`bookingLifecycle.email.${key}`, values);
}

/** "2026-10-05" → "5 October 2026" / "5 באוקטובר 2026". The input is a date, not an instant. */
function formatDate(date: string, locale: Locale): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString(locale === "en" ? "en-GB" : "he-IL", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

const BUTTON_STYLE =
  "display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;";

function shell(locale: Locale, t: EmailT, body: string) {
  return `
      <div dir="${emailDirection(locale)}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        ${body}
        <p style="color:#9f9f9f;margin-top:24px;">${t("signOff")}</p>
      </div>
    `;
}

/**
 * Where the patient's money went when a booking was settled. Each part is
 * independent: a package session and restored wallet credit can come back
 * alongside a card refund on the same booking.
 */
export interface MoneyReturned {
  /** From `settleCanceledBooking`: "refunded" → card, "credited" → wallet, anything else → nothing charged. */
  paymentStatus: string;
  /** The amount that was charged, when it was. */
  amount: number;
  packageSessionReturned: boolean;
  /** Wallet credit the patient had spent on the booking and got back. */
  creditRestored: number;
}

function moneyLines(t: EmailT, money: MoneyReturned): string {
  const lines: string[] = [];
  if (money.paymentStatus === "refunded" && money.amount > 0) {
    lines.push(t("moneyCard", { amount: money.amount }));
  } else if (money.paymentStatus === "credited" && money.amount > 0) {
    lines.push(t("moneyWallet", { amount: money.amount }));
  }
  if (money.packageSessionReturned) lines.push(t("moneyPackage"));
  if (money.creditRestored > 0) lines.push(t("moneyCreditRestored", { amount: money.creditRestored }));
  if (lines.length === 0) lines.push(t("moneyNotCharged"));
  return lines.map((line) => `<p>${line}</p>`).join("");
}

/** Terms §5.2–5.3 — the therapist didn't answer within 24 hours, so the request lapsed. */
export async function requestExpiredPatientEmail(params: {
  patientName: string;
  practitionerName: string;
  date: string;
  time: string;
  money: MoneyReturned;
  discoveryUrl: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const t = await emailTranslator(locale);
  const practitioner = escapeHtml(params.practitionerName);
  return {
    subject: t("expiredPatientSubject"),
    html: shell(
      locale,
      t,
      `
        <h1 style="color: #21544E;">${t("expiredPatientHeading")}</h1>
        <p>${t("greeting", { name: escapeHtml(params.patientName) })}</p>
        <p>${t("expiredPatientBody", {
          practitioner,
          date: formatDate(params.date, locale),
          time: escapeHtml(params.time),
        })}</p>
        ${moneyLines(t, params.money)}
        <p>${t("expiredPatientNext")}</p>
        <a href="${escapeHtml(params.discoveryUrl)}" style="${BUTTON_STYLE}">${t("findAnotherTherapist")}</a>
      `
    ),
  };
}

/** Terms §10.2 — cancelled inside the last 24 hours, so nothing comes back. */
export async function lateCancellationPatientEmail(params: {
  patientName: string;
  practitionerName: string;
  date: string;
  time: string;
  paidWithPackage: boolean;
  amount: number;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const t = await emailTranslator(locale);
  return {
    subject: t("lateCancelSubject"),
    html: shell(
      locale,
      t,
      `
        <h1 style="color: #21544E;">${t("lateCancelHeading")}</h1>
        <p>${t("greeting", { name: escapeHtml(params.patientName) })}</p>
        <p>${t("lateCancelBody", {
          practitioner: escapeHtml(params.practitionerName),
          date: formatDate(params.date, locale),
          time: escapeHtml(params.time),
        })}</p>
        <p style="background:#f5f5f5;border-radius:8px;padding:12px;">${
          params.paidWithPackage
            ? t("lateCancelPackage")
            : t("lateCancelPrivate", { amount: params.amount })
        }</p>
      `
    ),
  };
}

export interface AlternativeTherapist {
  name: string;
  city: string;
  /** Average rating, 0 when there are no reviews yet. */
  rating: number;
  bookUrl: string;
}

/**
 * Terms §10.4 / Agreement §4.4 — the therapist cancelled a confirmed session.
 * Everything comes back, and the patient is offered therapists who could see
 * them instead.
 */
export async function practitionerCanceledPatientEmail(params: {
  patientName: string;
  practitionerName: string;
  date: string;
  time: string;
  reason: string;
  money: MoneyReturned;
  alternatives: AlternativeTherapist[];
  discoveryUrl: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const t = await emailTranslator(locale);
  const practitioner = escapeHtml(params.practitionerName);

  const alternatives =
    params.alternatives.length === 0
      ? ""
      : `
        <h2 style="color: #21544E; font-size: 18px; margin-top: 24px;">${t("alternativesHeading")}</h2>
        ${params.alternatives
          .map(
            (a) => `
          <div style="border:1px solid #CDDBDB;border-radius:10px;padding:12px 16px;margin-top:10px;">
            <p style="margin:0;font-weight:bold;">${escapeHtml(a.name)}</p>
            <p style="margin:4px 0 0;color:#666;">${[
              a.city ? escapeHtml(a.city) : "",
              a.rating > 0 ? t("alternativeRating", { rating: a.rating.toFixed(1) }) : "",
            ]
              .filter(Boolean)
              .join(" · ")}</p>
            <a href="${escapeHtml(a.bookUrl)}" style="display:inline-block;margin-top:8px;color:#21544E;font-weight:bold;">${t("alternativeBook")}</a>
          </div>`
          )
          .join("")}
      `;

  return {
    subject: t("therapistCanceledSubject", { practitioner: params.practitionerName }),
    html: shell(
      locale,
      t,
      `
        <h1 style="color: #21544E;">${t("therapistCanceledHeading")}</h1>
        <p>${t("greeting", { name: escapeHtml(params.patientName) })}</p>
        <p>${t("therapistCanceledBody", {
          practitioner,
          date: formatDate(params.date, locale),
          time: escapeHtml(params.time),
        })}</p>
        ${
          params.reason
            ? `<p style="background:#f5f5f5;border-radius:8px;padding:12px;"><strong>${t("therapistCanceledReason")}</strong> ${escapeHtml(params.reason)}</p>`
            : ""
        }
        <p><strong>${t("therapistCanceledRefundHeading")}</strong></p>
        ${moneyLines(t, params.money)}
        ${alternatives}
        <a href="${escapeHtml(params.discoveryUrl)}" style="${BUTTON_STYLE}">${t("findAnotherTherapist")}</a>
      `
    ),
  };
}

/**
 * The reminder a therapist gets while a request waits for them. Bookings are
 * never approved on their behalf (client, 2026-09-11) — instead the request
 * lapses at the deadline, which the reminder names.
 */
export async function approvalReminderEmail(params: {
  practitionerName: string;
  patientName: string;
  domain: string;
  date: string;
  time: string;
  /** Israel wall-clock date and time the request lapses at. */
  deadlineDate: string;
  deadlineTime: string;
  dashboardUrl: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const t = await emailTranslator(locale);
  const patient = escapeHtml(params.patientName);
  return {
    subject: t("reminderSubject", { deadline: `${formatDate(params.deadlineDate, locale)} ${params.deadlineTime}` }),
    html: shell(
      locale,
      t,
      `
        <h1 style="color: #21544E;">${t("reminderHeading")}</h1>
        <p>${t("greeting", { name: escapeHtml(params.practitionerName) })}</p>
        <p>${
          params.domain
            ? t("reminderBodyWithDomain", {
                patient,
                domain: escapeHtml(params.domain),
                date: formatDate(params.date, locale),
                time: escapeHtml(params.time),
              })
            : t("reminderBody", {
                patient,
                date: formatDate(params.date, locale),
                time: escapeHtml(params.time),
              })
        }</p>
        <p style="background:#fff4d6;border-radius:8px;padding:12px;">${t("reminderDeadline", {
          date: formatDate(params.deadlineDate, locale),
          time: escapeHtml(params.deadlineTime),
        })}</p>
        <a href="${escapeHtml(params.dashboardUrl)}" style="${BUTTON_STYLE}">${t("reminderCta")}</a>
      `
    ),
  };
}

/** Tells the Heali team a request is about to lapse, while there is still time to call. */
export async function adminRequestExpiringEmail(params: {
  practitionerName: string;
  patientName: string;
  date: string;
  time: string;
  deadlineDate: string;
  deadlineTime: string;
  adminUrl: string;
  locale?: Locale;
}) {
  const locale = params.locale ?? "he";
  const t = await emailTranslator(locale);
  return {
    subject: t("adminExpiringSubject", { practitioner: params.practitionerName }),
    html: shell(
      locale,
      t,
      `
        <h1 style="color: #21544E;">${t("adminExpiringHeading")}</h1>
        <p>${t("adminExpiringBody", {
          practitioner: escapeHtml(params.practitionerName),
          patient: escapeHtml(params.patientName),
          date: formatDate(params.date, locale),
          time: escapeHtml(params.time),
        })}</p>
        <p>${t("adminExpiringDeadline", {
          date: formatDate(params.deadlineDate, locale),
          time: escapeHtml(params.deadlineTime),
        })}</p>
        <a href="${escapeHtml(params.adminUrl)}" style="${BUTTON_STYLE}">${t("adminExpiringCta")}</a>
      `
    ),
  };
}
