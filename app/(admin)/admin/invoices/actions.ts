"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import {
  formatPeriodLabel,
  periodFor,
  periodFromIso,
  resolveCurrentPeriod,
  type BillingPeriod,
} from "@/lib/income/period";
import { emailDirection, localeForUser } from "@/lib/email/locale";
import { fetchPayoutSettings, fetchVatStatuses, payoutForBooking } from "@/lib/payouts/amounts";
import { wherePayable } from "@/lib/payouts/eligibility";
import type { Locale } from "@/i18n/request";
import { getTranslations } from "next-intl/server";

interface ActionResult {
  success: boolean;
  error?: string;
}

async function requireAdmin(): Promise<string | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const admin = createAdminClient();
  const { data } = await admin.from("users").select("role").eq("id", user.id).maybeSingle();
  return data?.role === "admin" ? user.id : null;
}

export interface InvoiceTrackingRow {
  practitionerId: string;
  invoiceId: string | null;
  name: string;
  sessions: number;
  amount: number;
  submitted: boolean;
  submittedAt: string | null;
  status: "draft" | "pending_approval" | "approved";
  paidAt: string | null;
}

export interface InvoiceTracking {
  period: BillingPeriod;
  rows: InvoiceTrackingRow[];
  submittedCount: number;
  totalAmount: number;
}

/**
 * Who has submitted this month's receipt and who hasn't — therapist note T72.
 *
 * Built from the payable sessions (QR-verified or an approved report, not on
 * hold) rather than from the invoice table, so a therapist who earned money but
 * never submitted still appears — that absence is the entire point of the page.
 */
export async function fetchInvoiceTracking(periodStart?: string): Promise<InvoiceTracking | null> {
  if (!(await requireAdmin())) return null;

  const period = periodStart ? periodFromIso(periodStart) : resolveCurrentPeriod().period;
  const admin = createAdminClient();

  const [{ data: bookings }, { data: invoices }, settings, vatStatuses] = await Promise.all([
    // The payout eligibility rule (lib/payouts/eligibility.ts) — the same
    // sessions the therapist's own invoice counts.
    wherePayable(
      admin
        .from("bookings")
        .select("practitioner_id, price_at_booking, patient_package_id")
    )
      .gte("scheduled_date", period.start)
      .lte("scheduled_date", period.end),
    admin
      .from("practitioner_invoices")
      .select("id, practitioner_id, sessions, amount, status, submitted_at, paid_at")
      .eq("period_start", period.start),
    fetchPayoutSettings(),
    fetchVatStatuses(),
  ]);

  // What the therapist is owed, not what the patient paid — the same rule the
  // therapist's own income page and invoice use.
  const earned = new Map<string, { sessions: number; amount: number }>();
  for (const b of bookings ?? []) {
    const key = b.practitioner_id as string;
    const entry = earned.get(key) ?? { sessions: 0, amount: 0 };
    entry.sessions++;
    entry.amount += payoutForBooking(b, settings, vatStatuses.get(key) ?? "unknown");
    earned.set(key, entry);
  }

  const invoiceByPractitioner = new Map(
    (invoices ?? []).map((i) => [i.practitioner_id as string, i])
  );

  // Include anyone who either earned this month or already submitted.
  const practitionerIds = [
    ...new Set([...earned.keys(), ...invoiceByPractitioner.keys()]),
  ];
  if (practitionerIds.length === 0) {
    return { period, rows: [], submittedCount: 0, totalAmount: 0 };
  }

  const { data: profiles } = await admin
    .from("practitioner_profiles")
    .select("id, display_name")
    .in("id", practitionerIds);

  const names = new Map(
    (profiles ?? []).map((p) => [p.id as string, (p.display_name as string) ?? ""])
  );

  const rows: InvoiceTrackingRow[] = practitionerIds
    .map((id) => {
      const invoice = invoiceByPractitioner.get(id);
      const stats = earned.get(id);
      return {
        practitionerId: id,
        invoiceId: (invoice?.id as string) ?? null,
        name: names.get(id) || "—",
        // The submitted invoice is the source of truth once it exists.
        sessions: invoice ? Number(invoice.sessions) : stats?.sessions ?? 0,
        amount: Number((invoice ? Number(invoice.amount) : stats?.amount ?? 0).toFixed(2)),
        submitted: Boolean(invoice?.submitted_at),
        submittedAt: (invoice?.submitted_at as string) ?? null,
        status: (invoice?.status as InvoiceTrackingRow["status"]) ?? "draft",
        paidAt: (invoice?.paid_at as string) ?? null,
      };
    })
    // Not-yet-submitted first: those are the ones admin has to chase.
    .sort((a, b) => Number(a.submitted) - Number(b.submitted) || b.amount - a.amount);

  return {
    period,
    rows,
    submittedCount: rows.filter((r) => r.submitted).length,
    totalAmount: Number(rows.reduce((sum, r) => sum + r.amount, 0).toFixed(2)),
  };
}

/** T65 — admin approval is what moves an invoice to its final state. */
export async function approveInvoiceAsAdmin(invoiceId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const adminUserId = await requireAdmin();
  if (!adminUserId) return { success: false, error: t("noPermission") };

  const admin = createAdminClient();
  const { data: invoice, error } = await admin
    .from("practitioner_invoices")
    .update({
      status: "approved",
      approved_at: new Date().toISOString(),
      approved_by_admin_id: adminUserId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", invoiceId)
    .eq("status", "pending_approval")
    .select("practitioner_id, period_start, amount")
    .maybeSingle();

  if (error) return { success: false, error: t("invoiceApproveFailed") };
  if (!invoice) return { success: false, error: t("invoiceNotPendingApproval") };

  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("user_id")
    .eq("id", invoice.practitioner_id)
    .maybeSingle();

  if (profile?.user_id) {
    const period = periodFromIso(invoice.period_start as string);
    // The therapist reads this row, not the admin who approved it, so the month
    // is written in the therapist's stored language rather than the admin's.
    const recipientLocale = await localeForUser(profile.user_id as string);
    await admin.from("notifications").insert({
      user_id: profile.user_id,
      type: "invoice_approved",
      payload: {
        period: formatPeriodLabel(period, recipientLocale),
        amount: Number(invoice.amount),
      },
    });
  }

  return { success: true };
}

/** Records that the transfer went out, which is what closes the row (T58). */
export async function markInvoicePaid(invoiceId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  if (!(await requireAdmin())) return { success: false, error: t("noPermission") };

  const admin = createAdminClient();
  const { error } = await admin
    .from("practitioner_invoices")
    .update({ paid_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", invoiceId)
    .eq("status", "approved");

  if (error) return { success: false, error: t("paymentUpdateFailed") };
  return { success: true };
}

/**
 * The same billing month, written in the reader's language.
 *
 * The caller hands over `BillingPeriod.label`, which is always Hebrew because
 * the same string is stored on notification payloads. Matching it back to its
 * period lets an English reminder say "July 2026" instead of dropping a Hebrew
 * month into an English sentence; a label we can't place is passed through
 * untouched rather than mangled.
 */
function periodLabelIn(label: string, locale: Locale): string {
  if (locale !== "en" || !label) return label;
  const today = new Date();
  for (let monthsBack = 0; monthsBack < 24; monthsBack++) {
    const anchor = new Date(today.getFullYear(), today.getMonth() - monthsBack, 1);
    const period = periodFor(anchor.getFullYear(), anchor.getMonth());
    if (period.label === label) return formatPeriodLabel(period, locale);
  }
  return label;
}

/** T72 — nudge one therapist who hasn't submitted yet, outside the cron. */
export async function remindPractitioner(
  practitionerId: string,
  periodLabel: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  if (!(await requireAdmin())) return { success: false, error: t("noPermission") };

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("user_id, users!inner ( full_name, email )")
    .eq("id", practitionerId)
    .maybeSingle();
  if (!profile) return { success: false, error: t("practitionerNotFound") };

  const owner = profile.users as unknown as { full_name: string | null; email: string | null };

  // The therapist reads the nudge — both the in-app row and the email — so it
  // is written in their stored language, not in whatever the admin who pressed
  // "remind" happens to be using. One lookup serves both channels.
  const recipientLocale = await localeForUser(profile.user_id as string);
  const inHebrew = recipientLocale !== "en";
  const label = periodLabelIn(periodLabel, recipientLocale);

  await admin.from("notifications").insert({
    user_id: profile.user_id,
    type: "invoice_reminder",
    payload: { period: label },
  });

  if (owner.email) {
    await sendEmail({
      to: owner.email,
      subject: inHebrew
        ? `תזכורת: טרם הוגשה קבלה עבור ${label}`
        : `Reminder: your ${label} receipt is still missing`,
      html: `<div dir="${emailDirection(recipientLocale)}" style="font-family: Arial, sans-serif;">
        <p>${inHebrew ? "שלום" : "Hi"} ${owner.full_name ?? ""},</p>
        <p>${
          inHebrew
            ? `טרם הוגשה קבלה עבור ${label}. המועד האחרון הוא ה-10 לחודש.`
            : `We haven't received your receipt for ${label} yet. The deadline is the 10th of the month.`
        }</p>
      </div>`,
    });
  }

  return { success: true };
}
