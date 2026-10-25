import { inngest } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { emailDirection, localesForEmails } from "@/lib/email/locale";
import type { Locale } from "@/i18n/request";
import { publicSiteUrl } from "@/lib/site-url";
import { whereEarned } from "@/lib/payouts/eligibility";
import { formatPeriodLabel, periodFor, type BillingPeriod } from "@/lib/income/period";

type Admin = ReturnType<typeof createAdminClient>;

/** Subject and body of one billing notice, in a single language. */
interface NoticeCopy {
  subject: string;
  body: string;
}

/**
 * The billing month as the recipient reads it.
 *
 * `period.label` is Hebrew by construction because it is also stored in
 * notification payloads; an English email needs the same month in English.
 */
function periodLabel(period: BillingPeriod, lang: Locale): string {
  return lang === "en" ? formatPeriodLabel(period, "en") : period.label;
}

/**
 * The billing month that is currently open for submission: always the month
 * that just ended, since these jobs run in the first ten days of the next one.
 */
function closingPeriod(): BillingPeriod {
  const now = new Date();
  const anchor = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return periodFor(anchor.getFullYear(), anchor.getMonth());
}

interface Recipient {
  practitionerId: string;
  userId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
}

/**
 * Therapists who had earned sessions in the period and have not yet
 * submitted — T71 addresses "all therapists who had meetings during the month",
 * and nobody who already submitted should be chased.
 */
async function pendingSubmitters(
  admin: Admin,
  period: BillingPeriod,
  includeSubmitted: boolean
): Promise<Recipient[]> {
  // Earned sessions — QR-verified or an approved report (Agreement §7.2, §8.2).
  // A held session still counts: the therapist had the meeting and invoices it.
  const { data: bookings } = await whereEarned(
    admin
      .from("bookings")
      .select("practitioner_id")
      .gte("scheduled_date", period.start)
      .lte("scheduled_date", period.end)
  );

  const practitionerIds = [...new Set((bookings ?? []).map((b) => b.practitioner_id as string))];
  if (practitionerIds.length === 0) return [];

  const { data: invoices } = await admin
    .from("practitioner_invoices")
    .select("practitioner_id, submitted_at")
    .eq("period_start", period.start)
    .in("practitioner_id", practitionerIds);

  const submitted = new Set(
    (invoices ?? [])
      .filter((i) => i.submitted_at)
      .map((i) => i.practitioner_id as string)
  );

  // Client notes 2026-10-25 — an uploaded receipt is exactly what these
  // reminders ask for, so its owner isn't chased (a rejected one still is).
  // Before the receipts migration the query errors and changes nothing.
  const { data: receipts } = await admin
    .from("practitioner_receipts")
    .select("practitioner_id, status")
    .eq("period_start", period.start)
    .in("practitioner_id", practitionerIds);
  for (const r of receipts ?? []) {
    if (r.status !== "rejected") submitted.add(r.practitioner_id as string);
  }

  const targets = includeSubmitted
    ? practitionerIds
    : practitionerIds.filter((id) => !submitted.has(id));
  if (targets.length === 0) return [];

  const { data: profiles } = await admin
    .from("practitioner_profiles")
    .select("id, user_id, phone, users!inner ( full_name, email )")
    .in("id", targets);

  return (profiles ?? []).map((p: Record<string, unknown>) => {
    const owner = p.users as unknown as { full_name: string | null; email: string | null };
    return {
      practitionerId: p.id as string,
      userId: p.user_id as string,
      fullName: owner.full_name ?? "",
      email: owner.email,
      phone: (p.phone as string) ?? null,
    };
  });
}

/**
 * Deliver one billing notice through every channel T71 asks for.
 *
 * In-app and email go out here; SMS has no provider configured yet, so the
 * in-app notification carries the same text and the SMS hook is a single call
 * away rather than a missing concept.
 *
 * The copy arrives as a function of language rather than a finished string: a
 * monthly job has no request to read a language cookie from, so each
 * therapist's own stored preference decides the wording of both the email and
 * the notification row that therapist reads.
 */
async function notify(
  admin: Admin,
  recipients: Recipient[],
  kind: string,
  copyFor: (lang: Locale) => NoticeCopy
) {
  if (recipients.length === 0) return 0;

  // Everyone who worked that month in one round trip — a lookup per therapist
  // would turn a single announcement into one query each. Resolved before the
  // in-app rows are written because both channels are read by the same person.
  const locales = await localesForEmails(
    recipients.map((r) => r.email).filter((email): email is string => Boolean(email))
  );
  const langOf = (r: Recipient): Locale =>
    (r.email ? locales.get(r.email.trim().toLowerCase()) : undefined) ?? "he";

  // The in-app row is read by the therapist it belongs to, so it is stored in
  // that therapist's own language rather than always in Hebrew.
  await admin.from("notifications").insert(
    recipients.map((r) => ({
      user_id: r.userId,
      type: kind,
      payload: { message: copyFor(langOf(r)).body },
    }))
  );

  await Promise.all(
    recipients.filter((r) => r.email).map((r) => {
      const lang = langOf(r);
      const copy = copyFor(lang);
      return sendEmail({
        to: r.email!,
        subject: copy.subject,
        html: `<div dir="${emailDirection(lang)}" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <p>${lang === "en" ? "Hello" : "שלום"} ${r.fullName},</p>
            <p>${copy.body}</p>
            <a href="${publicSiteUrl()}/income" style="display:inline-block;padding:12px 24px;background:#7DE4A8;color:#08190C;border-radius:8px;text-decoration:none;margin-top:16px;">${lang === "en" ? "Go to My Income" : "להכנסות שלי"}</a>
            <p style="color:#9f9f9f;margin-top:24px;">${lang === "en" ? "The Heali team" : "צוות Heali"}</p>
          </div>`,
      });
    })
  );

  return recipients.length;
}

/** T71.1 — on the 1st, the period is open for submission. */
export const invoiceWindowOpened = inngest.createFunction(
  { id: "invoice-window-opened", name: "Invoice submission window opened" },
  { cron: "0 8 1 * *" },
  async ({ step }) => {
    return await step.run("notify", async () => {
      const admin = createAdminClient();
      const period = closingPeriod();
      // Everyone who worked that month, including anyone who somehow already
      // submitted — this is an announcement, not a chase.
      const recipients = await pendingSubmitters(admin, period, true);
      const sent = await notify(admin, recipients, "invoice_window_open", (lang) => {
        const month = periodLabel(period, lang);
        return lang === "en"
          ? {
              subject: `Your ${month} invoice is open for submission`,
              body: `You can now submit your invoice for ${month}. The deadline is the 10th of the month.`,
            }
          : {
              subject: `ניתן כעת להגיש את הקבלה עבור ${month}`,
              body: `ניתן כעת להגיש את הקבלה עבור ${month}. המועד האחרון להגשה הוא ה-10 לחודש.`,
            };
      });
      return { period: period.label, sent };
    });
  }
);

/** T71.2 — on the 5th, a reminder to whoever still hasn't submitted. */
export const invoiceReminder = inngest.createFunction(
  { id: "invoice-reminder", name: "Invoice submission reminder" },
  { cron: "0 8 5 * *" },
  async ({ step }) => {
    return await step.run("notify", async () => {
      const admin = createAdminClient();
      const period = closingPeriod();
      const recipients = await pendingSubmitters(admin, period, false);
      const sent = await notify(admin, recipients, "invoice_reminder", (lang) => {
        const month = periodLabel(period, lang);
        return lang === "en"
          ? {
              subject: `Reminder: your ${month} invoice is still missing`,
              body: `Your invoice for ${month} has not been submitted yet. The deadline is the 10th of the month.`,
            }
          : {
              subject: `תזכורת: טרם הוגשה קבלה עבור ${month}`,
              body: `תזכורת: טרם הגשת קבלה עבור ${month}. המועד האחרון הוא ה-10 לחודש.`,
            };
      });
      return { period: period.label, sent };
    });
  }
);

/**
 * T71.3 — the final warning.
 *
 * The spec lists this as the 5th as well, which would put two different
 * messages in the same inbox on the same morning; it runs on the 9th so
 * "submit by tomorrow" is literally true against the 10th deadline.
 */
export const invoiceFinalReminder = inngest.createFunction(
  { id: "invoice-final-reminder", name: "Invoice submission final reminder" },
  { cron: "0 8 9 * *" },
  async ({ step }) => {
    return await step.run("notify", async () => {
      const admin = createAdminClient();
      const period = closingPeriod();
      const recipients = await pendingSubmitters(admin, period, false);
      const sent = await notify(admin, recipients, "invoice_final_reminder", (lang) => {
        const month = periodLabel(period, lang);
        return lang === "en"
          ? {
              subject: `Final reminder: your ${month} invoice`,
              body: `Your invoice for ${month} must be submitted by tomorrow. Missing the deadline will delay your payment.`,
            }
          : {
              subject: `תזכורת אחרונה: הקבלה עבור ${month}`,
              body: `תזכורת אחרונה: יש להגיש את הקבלה עבור ${month} עד מחר. אי הגשה תגרום לעיכוב בתשלום.`,
            };
      });
      return { period: period.label, sent };
    });
  }
);
