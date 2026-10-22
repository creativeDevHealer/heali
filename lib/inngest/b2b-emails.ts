import { inngest } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import {
  orgNoEmployeesNudgeEmail,
  orgDormantEmail,
  orgEventReminderEmail,
  orgRetainerChargeFailedEmail,
  orgRetainerEndingEmail,
  employeeCreditLowEmail,
  employeeRetainerEndingEmail,
  employeeUnusedCreditEmail,
  type EventReminderEmployee,
} from "@/lib/email/b2b-templates";
import { localeForEmail, localesForEmails } from "@/lib/email/locale";
import type { Locale } from "@/i18n/request";
import { fetchB2bSettings, localisedEventLabel } from "@/lib/settings/b2b";
import { publicSiteUrl } from "@/lib/site-url";
import { isCreditExpired } from "@/lib/credits/expiry";

type Admin = ReturnType<typeof createAdminClient>;

/**
 * Read one address out of a bulk lookup.
 *
 * Every sweep below mails a whole list, so the language for the list is
 * resolved in a single query and each send reads its answer from here; anyone
 * absent from the map never chose a language, which is Hebrew.
 */
function localeOf(map: Map<string, Locale>, email: string | null | undefined): Locale {
  return map.get((email ?? "").trim().toLowerCase()) ?? "he";
}

// NEXT_PUBLIC_APP_URL, read here before, isn’t part of the env (NEXT_PUBLIC_SITE_URL
// is), so these links fell back to localhost.
const APP_URL = () => publicSiteUrl();

/** Days between two ISO dates, ignoring time of day. */
function daysSince(iso: string): number {
  const then = new Date(iso);
  then.setHours(0, 0, 0, 0);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.round((now.getTime() - then.getTime()) / 86_400_000);
}

/**
 * When this kind of email last went out for this subject, or null.
 *
 * Every scheduled B2B email is "at most once per period", and the crons below
 * run daily — this is what stops a nudge becoming a daily nag.
 */
async function lastSentAt(admin: Admin, kind: string, refId: string): Promise<string | null> {
  const { data } = await admin
    .from("automated_email_log")
    .select("sent_at")
    .eq("kind", kind)
    .eq("ref_id", refId)
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.sent_at as string) ?? null;
}

async function recordSent(admin: Admin, kind: string, refId: string) {
  await admin.from("automated_email_log").insert({ kind, ref_id: refId });
}

/** MM-DD of a date, for matching an anniversary regardless of year. */
function monthDay(iso: string) {
  return iso.slice(5, 10);
}

function addDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function formatDate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

/**
 * #78 — three days after registration with an empty roster and nothing sent.
 *
 * Event-driven rather than a cron sweep: the org's own registration is the
 * clock, so the nudge lands exactly 72 hours in for every account.
 */
export const orgOnboardingNudge = inngest.createFunction(
  { id: "org-onboarding-nudge", name: "Nudge orgs that registered but did nothing" },
  { event: "org/registered" },
  async ({ event, step }) => {
    const orgId = event.data.orgId as string;
    if (!orgId) return { skipped: "missing orgId" };

    await step.sleep("wait-3d", "3d");

    return await step.run("nudge-if-still-empty", async () => {
      const admin = createAdminClient();
      const { data: org } = await admin
        .from("organizations")
        .select("id, legal_name, trade_name, contact_email")
        .eq("id", orgId)
        .maybeSingle();
      if (!org) return { skipped: "org not found" };

      const [{ count: employees }, { count: sends }] = await Promise.all([
        admin
          .from("org_employees")
          .select("id", { count: "exact", head: true })
          .eq("org_id", orgId),
        admin
          .from("org_gift_sends")
          .select("id", { count: "exact", head: true })
          .eq("org_id", orgId),
      ]);

      // They got going on their own — nothing to nudge.
      if ((employees ?? 0) > 0 || (sends ?? 0) > 0) return { skipped: "org is active" };

      const template = orgNoEmployeesNudgeEmail({
        orgName: (org.trade_name as string) || (org.legal_name as string),
        dashboardLink: `${APP_URL()}/business/dashboard`,
        locale: await localeForEmail(org.contact_email as string),
      });
      await sendEmail({
        to: org.contact_email as string,
        subject: template.subject,
        html: template.html,
      });
      await recordSent(admin, "org_onboarding_nudge", orgId);
      return { nudged: orgId };
    });
  }
);

/**
 * #80 — orgs that have gone quiet for 30 days.
 *
 * Distinct from the event reminders below: this catches silence unrelated to
 * any employee occasion, so it's capped to once a month per org.
 */
export const dormantOrgReminder = inngest.createFunction(
  { id: "dormant-org-reminder", name: "Re-engage orgs with no activity in 30 days" },
  { cron: "0 9 * * *" },
  async ({ step }) => {
    return await step.run("sweep", async () => {
      const admin = createAdminClient();
      const { data: orgs } = await admin
        .from("organizations")
        .select("id, legal_name, trade_name, contact_email, created_at")
        .is("suspended_at", null);

      // One lookup for every candidate contact, not one per email sent.
      const locales = await localesForEmails(
        (orgs ?? []).map((o) => (o.contact_email as string) ?? "")
      );

      let sent = 0;
      for (const org of orgs ?? []) {
        const orgId = org.id as string;

        const [{ data: lastSend }, { data: livePlans }] = await Promise.all([
          admin
            .from("org_gift_sends")
            .select("sent_at")
            .eq("org_id", orgId)
            .not("sent_at", "is", null)
            .order("sent_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          admin
            .from("org_retainer_plans")
            .select("id")
            .eq("org_id", orgId)
            .is("cancelled_at", null)
            .limit(1),
        ]);

        // A running retainer is ongoing activity, so those orgs are never dormant.
        if (livePlans && livePlans.length > 0) continue;

        const reference = (lastSend?.sent_at as string) ?? (org.created_at as string);
        if (daysSince(reference) < 30) continue;

        const previous = await lastSentAt(admin, "org_dormant", orgId);
        if (previous && daysSince(previous) < 30) continue;

        const template = orgDormantEmail({
          orgName: (org.trade_name as string) || (org.legal_name as string),
          sendLink: `${APP_URL()}/business/send`,
          locale: localeOf(locales, org.contact_email as string),
        });
        await sendEmail({
          to: org.contact_email as string,
          subject: template.subject,
          html: template.html,
        });
        await recordSent(admin, "org_dormant", orgId);
        sent++;
      }
      return { sent };
    });
  }
);

/**
 * #81 / #88 / #89 — seven days before employee birthdays and work
 * anniversaries.
 *
 * Both events share one email per org per day so HR gets a single message
 * rather than one per employee.
 */
export const employeeEventReminders = inngest.createFunction(
  { id: "employee-event-reminders", name: "Remind HR of upcoming employee events" },
  { cron: "0 9 * * *" },
  async ({ step }) => {
    return await step.run("sweep", async () => {
      const admin = createAdminClient();
      const targetDate = addDays(7);
      const target = monthDay(targetDate);

      // #95 — one reminder per admin-defined event type, not two fixed ones.
      const [{ data: orgs }, settings] = await Promise.all([
        admin
          .from("organizations")
          .select("id, legal_name, trade_name, contact_email")
          .is("suspended_at", null),
        fetchB2bSettings(),
      ]);

      // One lookup for every HR contact; the inner loop can send several
      // emails per org, one per configured event type.
      const locales = await localesForEmails(
        (orgs ?? []).map((o) => (o.contact_email as string) ?? "")
      );

      let sent = 0;
      for (const org of orgs ?? []) {
        const orgId = org.id as string;
        const { data: employees } = await admin
          .from("org_employees")
          .select("id, full_name, date_of_birth, start_date")
          .eq("org_id", orgId);

        const orgName = (org.trade_name as string) || (org.legal_name as string);
        const orgLocale = localeOf(locales, org.contact_email as string);

        for (const type of settings.eventTypes) {
          const list: EventReminderEmployee[] = [];
          for (const e of employees ?? []) {
            const value = (
              type.field === "date_of_birth" ? e.date_of_birth : e.start_date
            ) as string | null;
            if (!value || monthDay(value) !== target) continue;
            // A start date landing on today+7 in the same year is the hire date
            // itself, not an anniversary of it.
            if (type.field === "start_date" && value.slice(0, 4) === targetDate.slice(0, 4)) {
              continue;
            }
            list.push({ fullName: e.full_name as string, date: formatDate(value) });
          }
          if (list.length === 0) continue;

          const kind = `event_${type.key}`;
          const previous = await lastSentAt(admin, kind, orgId);
          if (previous && daysSince(previous) < 1) continue;

          const template = orgEventReminderEmail({
            // The label is the subject line's subject ("Birthday coming up for
            // your employees"), so it follows the HR contact's own language
            // rather than leaving a Hebrew phrase inside an English sentence.
            eventLabel: localisedEventLabel(type, orgLocale),
            employees: list,
            wizardLink: `${APP_URL()}/business/send?event=${type.key}`,
            locale: orgLocale,
          });
          await sendEmail({
            to: org.contact_email as string,
            subject: `${orgName} — ${template.subject}`,
            html: template.html,
          });
          await recordSent(admin, kind, orgId);
          sent++;
        }
      }
      return { sent };
    });
  }
);

/**
 * #90 (HR) and #92.2 (employees) — a retainer plan approaching its end date.
 *
 * HR is warned 14 days out so there is time to extend before a load is missed;
 * the enrolled employees get their own notice on the same schedule so nobody
 * discovers it from an empty wallet.
 */
export const retainerEndingReminder = inngest.createFunction(
  { id: "retainer-ending-reminder", name: "Warn before a retainer plan ends" },
  { cron: "30 9 * * *" },
  async ({ step }) => {
    return await step.run("sweep", async () => {
      const admin = createAdminClient();
      const target = addDays(14);

      const { data: plans } = await admin
        .from("org_retainer_plans")
        .select("id, name, org_id, amount_per_employee, end_date, organizations!inner ( legal_name, trade_name, contact_email )")
        .is("cancelled_at", null)
        .eq("end_date", target);

      let sent = 0;
      for (const plan of plans ?? []) {
        const planId = plan.id as string;
        if (await lastSentAt(admin, "retainer_ending", planId)) continue;

        const org = plan.organizations as unknown as {
          legal_name: string;
          trade_name: string | null;
          contact_email: string;
        };
        const orgName = org.trade_name || org.legal_name;

        const { data: members } = await admin
          .from("org_retainer_members")
          .select("org_employees ( full_name, email )")
          .eq("plan_id", planId)
          .is("removed_at", null);

        // HR and the enrolled roster resolved together — one query covers both
        // the notice below and every employee copy that follows it.
        const locales = await localesForEmails([
          org.contact_email,
          ...(members ?? []).map((m: Record<string, unknown>) => {
            const member = m.org_employees as unknown as { email: string } | null;
            return member?.email ?? "";
          }),
        ]);

        const hrTemplate = orgRetainerEndingEmail({
          orgName,
          planName: plan.name as string,
          endDate: formatDate(plan.end_date as string),
          employees: members?.length ?? 0,
          amount: Number(plan.amount_per_employee),
          retainerLink: `${APP_URL()}/business/dashboard/retainer`,
          locale: localeOf(locales, org.contact_email),
        });
        await sendEmail({
          to: org.contact_email,
          subject: hrTemplate.subject,
          html: hrTemplate.html,
        });

        await Promise.all(
          (members ?? []).map((m: Record<string, unknown>) => {
            const employee = m.org_employees as unknown as {
              full_name: string;
              email: string;
            } | null;
            if (!employee?.email) return Promise.resolve({ success: true });
            const template = employeeRetainerEndingEmail({
              fullName: employee.full_name,
              orgName,
              endDate: formatDate(plan.end_date as string),
              discoveryLink: `${APP_URL()}/discovery`,
              locale: localeOf(locales, employee.email),
            });
            return sendEmail({
              to: employee.email,
              subject: template.subject,
              html: template.html,
            });
          })
        );

        await recordSent(admin, "retainer_ending", planId);
        sent++;
      }
      return { sent };
    });
  }
);

/**
 * #79 — a declined monthly charge, and the escalation a day later.
 *
 * Driven off `org_retainer_charges.status = 'failed'`, which is what the
 * payment integration sets when the gateway declines; this job only decides
 * who to tell and when, so it needs no knowledge of the provider.
 */
export const retainerChargeFailureAlerts = inngest.createFunction(
  { id: "retainer-charge-failure-alerts", name: "Alert HR about failed retainer charges" },
  { cron: "0 8 * * *" },
  async ({ step }) => {
    return await step.run("sweep", async () => {
      const admin = createAdminClient();
      const { data: failures } = await admin
        .from("org_retainer_charges")
        .select("id, amount, created_at, org_retainer_plans!inner ( name, org_id, organizations!inner ( legal_name, trade_name, contact_email ) )")
        .eq("status", "failed");

      // One email per org, listing every affected plan — HR needs one action
      // (update the card), not one email per plan.
      const byOrg = new Map<
        string,
        { orgName: string; email: string; plans: string[]; amount: number; oldest: string }
      >();

      for (const charge of failures ?? []) {
        const plan = charge.org_retainer_plans as unknown as {
          name: string;
          org_id: string;
          organizations: { legal_name: string; trade_name: string | null; contact_email: string };
        };
        const entry = byOrg.get(plan.org_id) ?? {
          orgName: plan.organizations.trade_name || plan.organizations.legal_name,
          email: plan.organizations.contact_email,
          plans: [],
          amount: 0,
          oldest: charge.created_at as string,
        };
        entry.plans.push(plan.name);
        entry.amount += Number(charge.amount);
        if ((charge.created_at as string) < entry.oldest) entry.oldest = charge.created_at as string;
        byOrg.set(plan.org_id, entry);
      }

      // Every affected HR contact in one round trip.
      const locales = await localesForEmails([...byOrg.values()].map((row) => row.email));

      let sent = 0;
      for (const [orgId, entry] of byOrg) {
        // Unresolved for more than the one-day grace period escalates once.
        const isEscalation = daysSince(entry.oldest) >= 1;
        const kind = isEscalation ? "retainer_charge_failed_escalation" : "retainer_charge_failed";
        if (await lastSentAt(admin, kind, orgId)) continue;

        const template = orgRetainerChargeFailedEmail({
          orgName: entry.orgName,
          planNames: [...new Set(entry.plans)],
          amount: Number(entry.amount.toFixed(2)),
          billingLink: `${APP_URL()}/business/dashboard/budget`,
          isEscalation,
          locale: localeOf(locales, entry.email),
        });
        await sendEmail({ to: entry.email, subject: template.subject, html: template.html });
        await recordSent(admin, kind, orgId);
        sent++;
      }
      return { sent };
    });
  }
);

/**
 * #92.1 and #93 — the two employee-facing wallet reminders.
 *
 * Both look at the same population (people holding org credit) and differ only
 * in whether anything has been booked, so one sweep answers both and nobody
 * receives two messages about the same wallet on the same day.
 */
export const employeeCreditReminders = inngest.createFunction(
  { id: "employee-credit-reminders", name: "Remind employees about unused org credit" },
  { cron: "0 10 * * *" },
  async ({ step }) => {
    return await step.run("sweep", async () => {
      const admin = createAdminClient();

      // Only gift recipients — retainer members are covered by the plan-ending
      // reminder above and keep receiving loads until then.
      const { data: recipients } = await admin
        .from("org_gift_recipients")
        .select("claimed_by, claimed_at")
        .not("claimed_by", "is", null)
        .not("claimed_at", "is", null);

      const claimants = new Map<string, string>();
      for (const r of recipients ?? []) {
        const userId = r.claimed_by as string;
        const claimedAt = r.claimed_at as string;
        // Keep the earliest claim — the reminder clock starts at the first gift.
        const existing = claimants.get(userId);
        if (!existing || claimedAt < existing) claimants.set(userId, claimedAt);
      }
      if (claimants.size === 0) return { lowBalance: 0, unused: 0 };

      const userIds = [...claimants.keys()];
      const [{ data: users }, { data: credits }, { data: bookings }] = await Promise.all([
        admin.from("users").select("id, full_name, email").in("id", userIds),
        // `*` so `expires_at` is read once its migration has run (2026-10-20).
        admin.from("credits").select("*").in("patient_id", userIds),
        admin.from("bookings").select("patient_id").in("patient_id", userIds),
      ]);

      const balances = new Map<string, number>();
      for (const c of credits ?? []) {
        // Expired business benefit isn't a balance worth a reminder.
        if (c.status !== "active" || isCreditExpired(c.expires_at as string | null | undefined)) continue;
        const patientId = c.patient_id as string;
        balances.set(patientId, (balances.get(patientId) ?? 0) + Number(c.amount));
      }
      const hasBooked = new Set((bookings ?? []).map((b) => b.patient_id as string));

      // One lookup for everyone holding org credit; the sweep below can mail
      // any of them.
      const locales = await localesForEmails(
        (users ?? []).map((u) => (u.email as string) ?? "")
      );

      let lowBalance = 0;
      let unused = 0;

      for (const user of users ?? []) {
        const userId = user.id as string;
        const balance = Number((balances.get(userId) ?? 0).toFixed(2));
        if (balance <= 0 || !user.email) continue;
        const locale = localeOf(locales, user.email as string);

        if (!hasBooked.has(userId)) {
          // #93 — first nudge a week after claiming, then monthly while unused.
          const claimedAt = claimants.get(userId)!;
          if (daysSince(claimedAt) < 7) continue;
          const previous = await lastSentAt(admin, "credit_unused", userId);
          if (previous && daysSince(previous) < 30) continue;

          const template = employeeUnusedCreditEmail({
            fullName: (user.full_name as string) ?? "",
            balance,
            discoveryLink: `${APP_URL()}/discovery`,
            locale,
          });
          await sendEmail({
            to: user.email as string,
            subject: template.subject,
            html: template.html,
          });
          await recordSent(admin, "credit_unused", userId);
          unused++;
          continue;
        }

        // #92.1 — they are using it, and it's nearly gone. Sent once: there is
        // no more coming from a one-time gift, so repeating adds nothing.
        if (balance >= 150) continue;
        if (await lastSentAt(admin, "credit_low", userId)) continue;

        const template = employeeCreditLowEmail({
          fullName: (user.full_name as string) ?? "",
          balance,
          discoveryLink: `${APP_URL()}/discovery`,
          locale,
        });
        await sendEmail({
          to: user.email as string,
          subject: template.subject,
          html: template.html,
        });
        await recordSent(admin, "credit_low", userId);
        lowBalance++;
      }

      return { lowBalance, unused };
    });
  }
);
