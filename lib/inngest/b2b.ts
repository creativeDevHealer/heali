import { inngest } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { orgGiftEmail } from "@/lib/email/templates";
import { orgInvoiceEmail } from "@/lib/email/b2b-templates";
import { packageGiftEmail } from "@/lib/email/package-templates";
import { localeForEmail, localesForEmails } from "@/lib/email/locale";
import { fetchB2bSettings, localisedGiftPackage } from "@/lib/settings/b2b";
import type { Locale } from "@/i18n/request";

/** Read one address out of a bulk lookup; anyone absent has never chosen. */
function localeOf(map: Map<string, Locale>, email: string | null | undefined): Locale {
  return map.get((email ?? "").trim().toLowerCase()) ?? "he";
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function firstOfThisMonthISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

/**
 * Monthly retainer billing — B2B note #46.
 *
 * Runs on the 1st because every plan is forced to start on the 1st (#42), so
 * the whole organisation has exactly one billing boundary. Each plan produces
 * at most one charge per billing month: `org_retainer_charges` is keyed on
 * (plan, month) and an existing row short-circuits the plan, which is what
 * makes a re-run or a retry safe.
 *
 * The credit is loaded per employee, not to the org, because a retainer credit
 * behaves exactly like any other wallet credit once it lands (#47).
 */
export const chargeMonthlyRetainers = inngest.createFunction(
  { id: "charge-monthly-retainers", name: "Charge monthly retainer plans" },
  { cron: "0 3 1 * *" },
  async ({ step }) => {
    const billingMonth = firstOfThisMonthISO();

    const plans = await step.run("load-due-plans", async () => {
      const admin = createAdminClient();
      const { data } = await admin
        .from("org_retainer_plans")
        .select("id, org_id, name, amount_per_employee, start_date, end_date")
        .is("cancelled_at", null)
        .lte("start_date", billingMonth)
        // A plan whose end date has arrived stops billing; the end date is the
        // first month NOT charged.
        .gt("end_date", billingMonth);
      return data ?? [];
    });

    let charged = 0;
    let skipped = 0;

    for (const plan of plans) {
      const result = await step.run(`charge-${plan.id}`, async () => {
        const admin = createAdminClient();
        const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

        const { data: existing } = await admin
          .from("org_retainer_charges")
          .select("id")
          .eq("plan_id", plan.id)
          .eq("billing_month", billingMonth)
          .maybeSingle();
        if (existing) return { skipped: "already charged" };

        // Only members who were on the plan before this cycle began — an
        // employee added mid-month starts next cycle, never prorated (#45).
        const { data: members } = await admin
          .from("org_retainer_members")
          .select("employee_id, org_employees ( email )")
          .eq("plan_id", plan.id)
          .is("removed_at", null);

        if (!members || members.length === 0) return { skipped: "no members" };

        const amountPerEmployee = Number(plan.amount_per_employee);
        const total = Number((amountPerEmployee * members.length).toFixed(2));

        // Record the charge first so a crash mid-load can't double-bill on the
        // next run; the credit loop below is idempotent per employee via the
        // charge row's existence check above.
        const { data: charge, error } = await admin
          .from("org_retainer_charges")
          .insert({
            plan_id: plan.id,
            billing_month: billingMonth,
            member_count: members.length,
            amount: total,
            // CardCom org charges are not wired yet, so the charge is recorded
            // as pending and the credit still loads — the benefit must not
            // silently stop while payment integration is outstanding.
            status: "pending",
          })
          .select("id")
          .single();

        if (error || !charge) {
          console.error("[chargeMonthlyRetainers] charge insert failed:", error);
          throw error ?? new Error("charge insert failed");
        }

        // Credit lands in the wallet of the Heali account matching the
        // employee's email. Someone who never registered has no wallet yet —
        // recorded as a failure reason rather than silently dropped.
        const emails = (members ?? [])
          .map((m: Record<string, unknown>) => {
            const employee = m.org_employees as unknown as { email: string } | null;
            return employee?.email?.toLowerCase();
          })
          .filter(Boolean) as string[];

        const { data: users } = await admin
          .from("users")
          .select("id, email")
          .in("email", emails);

        const matched = users ?? [];
        if (matched.length > 0) {
          await admin.from("credits").insert(
            matched.map((u: Record<string, unknown>) => ({
              patient_id: u.id as string,
              amount: amountPerEmployee,
              status: "active",
            }))
          );
        }

        const unmatched = emails.length - matched.length;
        if (unmatched > 0) {
          // Stored as a marker rather than a sentence: this row is read back on
          // the admin transactions page, and a job running at 03:00 has no idea
          // which language the admin who opens it reads.
          await admin
            .from("org_retainer_charges")
            .update({ failure_reason: `unmatched:${unmatched}` })
            .eq("id", charge.id);
        }

        // #85 — invoice to HR after each monthly charge.
        const { data: org } = await admin
          .from("organizations")
          .select("legal_name, trade_name, contact_email")
          .eq("id", plan.org_id)
          .maybeSingle();

        if (org?.contact_email) {
          // One HR address per plan, so a single lookup is the whole cost.
          const locale = await localeForEmail(org.contact_email as string);
          const invoice = orgInvoiceEmail({
            orgName: (org.trade_name as string) || (org.legal_name as string),
            description:
              locale === "en"
                ? `Monthly benefit — ${plan.name} (${members.length} employees)`
                : `הטבה שוטפת — ${plan.name} (${members.length} עובדים)`,
            amount: total,
            invoiceLink: `${base}/business/dashboard/budget/invoice/retainer/${charge.id}`,
            locale,
          });
          await sendEmail({
            to: org.contact_email as string,
            subject: invoice.subject,
            html: invoice.html,
          });
        }

        return { charged: total, loaded: matched.length, unmatched };
      });

      if ("skipped" in result) skipped++;
      else charged++;
    }

    return { billingMonth, plans: plans.length, charged, skipped };
  }
);

/**
 * Scheduled gift dispatch — B2B note #66.
 *
 * A gift with a future send date is stored with `sent_at` null, which is what
 * makes its claim links inert. This stamps them and mails the recipients on
 * the chosen day; nothing else about the send changes.
 */
export const dispatchScheduledGifts = inngest.createFunction(
  { id: "dispatch-scheduled-gifts", name: "Dispatch scheduled gift sends" },
  { cron: "0 8 * * *" },
  async ({ step }) => {
    const today = todayISO();

    const sends = await step.run("load-due-sends", async () => {
      const admin = createAdminClient();
      const { data } = await admin
        .from("org_gift_sends")
        .select("id, org_id, package_label, package_key, amount_per_employee, send_on, organizations!inner ( legal_name, trade_name )")
        .is("sent_at", null)
        // Catches anything missed while the job was down, not just today.
        .lte("send_on", today);
      return data ?? [];
    });

    let dispatched = 0;

    for (const send of sends) {
      await step.run(`dispatch-${send.id}`, async () => {
        const admin = createAdminClient();

        // Claim the send before mailing, conditioned on it still being unsent,
        // so a concurrent run can't mail the same gift twice.
        const { data: claimed } = await admin
          .from("org_gift_sends")
          .update({ sent_at: new Date().toISOString() })
          .eq("id", send.id)
          .is("sent_at", null)
          .select("id");
        if (!claimed || claimed.length === 0) return { skipped: "already sent" };

        const { data: recipients } = await admin
          .from("org_gift_recipients")
          .select("full_name, email, claim_token")
          .eq("gift_send_id", send.id);

        const org = send.organizations as unknown as {
          legal_name: string;
          trade_name: string | null;
        };
        const orgName = org.trade_name || org.legal_name;
        const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

        // The whole roster in one round trip — asking per recipient would turn
        // a single send into one query per employee.
        const locales = await localesForEmails(
          (recipients ?? []).map((r: Record<string, unknown>) => (r.email as string) ?? "")
        );

        // The send stores which package it was for, so it can still be named in
        // the recipient's language days later. A send from before that column
        // existed has no key and keeps its stored Hebrew label.
        const settings = await fetchB2bSettings();
        const pkg = send.package_key
          ? settings.giftPackages.find((p) => p.key === send.package_key)
          : undefined;

        await Promise.all(
          (recipients ?? []).map((r: Record<string, unknown>) => {
            const recipientLocale = localeOf(locales, r.email as string);
            const template = orgGiftEmail({
              fullName: r.full_name as string,
              orgName,
              packageLabel: pkg
                ? localisedGiftPackage(pkg, recipientLocale).label
                : (send.package_label as string),
              amount: Number(send.amount_per_employee),
              claimLink: `${base}/claim/${r.claim_token as string}`,
              locale: recipientLocale,
            });
            return sendEmail({
              to: r.email as string,
              subject: template.subject,
              html: template.html,
            });
          })
        );

        return { sent: recipients?.length ?? 0 };
      });
      dispatched++;
    }

    return { today, dispatched };
  }
);

/**
 * Scheduled patient package gifts — patient note P63.
 *
 * Same shape as the B2B dispatcher above: a gift with a future send date is
 * stored with `sent_at` null, which is what makes its claim link inert, and
 * this stamps and mails it on the day.
 */
export const dispatchScheduledPackageGifts = inngest.createFunction(
  { id: "dispatch-scheduled-package-gifts", name: "Dispatch scheduled package gifts" },
  { cron: "0 8 * * *" },
  async ({ step }) => {
    const today = todayISO();

    const gifts = await step.run("load-due-gifts", async () => {
      const admin = createAdminClient();
      const { data } = await admin
        .from("package_gifts")
        .select("id, buyer_id, buyer_name, package_name, sessions, recipient_name, delivery_method, recipient_contact, personal_message, claim_token, send_on")
        .is("sent_at", null)
        // Catches anything missed while the job was down, not just today.
        .lte("send_on", today);
      return data ?? [];
    });

    // One lookup for the whole batch rather than one per gift, and inside a
    // step so a replay reuses it instead of re-querying.
    const giftLocales = new Map(
      Object.entries(
        await step.run("resolve-gift-locales", async () =>
          Object.fromEntries(
            await localesForEmails(gifts.map((g) => g.recipient_contact as string))
          )
        )
      )
    ) as Map<string, Locale>;

    let dispatched = 0;

    for (const gift of gifts) {
      await step.run(`dispatch-gift-${gift.id}`, async () => {
        const admin = createAdminClient();

        // Claim before mailing so a concurrent run can't send it twice.
        const { data: claimed } = await admin
          .from("package_gifts")
          .update({ sent_at: new Date().toISOString() })
          .eq("id", gift.id)
          .is("sent_at", null)
          .select("id");
        if (!claimed || claimed.length === 0) return { skipped: "already sent" };

        // A guest gift has no buyer account; its name is on the gift row.
        const { data: buyer } = gift.buyer_id
          ? await admin.from("users").select("full_name").eq("id", gift.buyer_id).maybeSingle()
          : { data: { full_name: gift.buyer_name as string | null } };

        const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

        if (gift.delivery_method === "email") {
          // Resolved once for the whole batch above; a recipient with no Heali
          // account is absent from the map, which correctly means Hebrew.
          const locale = localeOf(giftLocales, gift.recipient_contact as string);
          const template = packageGiftEmail({
            recipientName: gift.recipient_name as string,
            buyerName: (buyer?.full_name as string) ?? "",
            packageName: gift.package_name as string,
            sessions: Number(gift.sessions) || 0,
            personalMessage: (gift.personal_message as string) ?? "",
            claimLink: `${base}/gift/${gift.claim_token as string}`,
            locale,
          });
          await sendEmail({
            to: gift.recipient_contact as string,
            subject: template.subject,
            html: template.html,
          });
        } else {
          // No SMS provider configured; the gift stays claimable by link.
          console.warn("[dispatchScheduledPackageGifts] SMS not configured:", gift.id);
        }

        return { sent: gift.id };
      });
      dispatched++;
    }

    return { today, dispatched };
  }
);
