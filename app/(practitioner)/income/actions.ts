"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { emailDirection, localesForEmails } from "@/lib/email/locale";
import { getLocale, getTranslations } from "next-intl/server";
import { localisedName, type LocalisableName } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import {
  approvalDeadline,
  formatPeriodLabel,
  periodFromIso,
  resolveCurrentPeriod,
  type BillingPeriod,
} from "@/lib/income/period";
import {
  fetchPayoutSettings,
  payoutBreakdown,
  payoutForBooking,
  vatStatusOf,
} from "@/lib/payouts/amounts";
import {
  PAYOUT_ELIGIBILITY_COLUMNS,
  earnedBasis,
  whereEarned,
  wherePayable,
  type EarnedBasis,
} from "@/lib/payouts/eligibility";
import { fetchOffsetsFor } from "@/lib/payouts/adjustments";
import type { PayoutOffset } from "@/lib/payouts/offsets";

interface ActionResult {
  success: boolean;
  error?: string;
}

export type InvoiceStatus = "draft" | "pending_approval" | "approved";

export interface IncomeSession {
  id: string;
  date: string;
  patientName: string;
  treatmentType: string;
  /** What the patient paid for the session. */
  price: number;
  fromPackage: boolean;
  /** What Heali pays the therapist for it. */
  amount: number;
  /** QR scan, or the admin-approved report that made it payable. */
  basis: EarnedBasis;
  /** Agreement §7.4 — withheld while Heali looks into it; not in the total. */
  onHold: boolean;
  holdReason: string | null;
}

export interface PaymentHistoryRow {
  id: string;
  period: BillingPeriod;
  sessions: number;
  amount: number;
  status: InvoiceStatus;
  paidAt: string | null;
}

export interface IncomeSummary {
  period: BillingPeriod;
  businessNumber: string;
  vatStatus: string;
  /** T70 — all four bank fields are required before an invoice can be sent. */
  bankComplete: boolean;
  sessions: IncomeSession[];
  /** Payable sessions only — held ones are listed but not counted. */
  totalAmount: number;
  payableCount: number;
  /** On hold in this period (Agreement §7.4). */
  heldAmount: number;
  /**
   * Agreement §7.5 — amounts owed to Heali, deducted from the next payment.
   * Open ones first; deducted and withdrawn ones follow as history.
   */
  offsets: PayoutOffset[];
  openOffsetTotal: number;
  /** The payout rule in force, so the page can explain the amounts. */
  commissionPercent: number;
  packageSessionPayout: number;
  invoiceStatus: InvoiceStatus;
  /** T60 — true while the therapist is still approving last month's invoice. */
  isApprovalWindow: boolean;
  approvalDeadline: string;
  history: PaymentHistoryRow[];
}

async function currentPractitioner() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const admin = createAdminClient();
  const { data } = await admin
    .from("practitioner_profiles")
    .select("id, user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  return data ? { profileId: data.id as string, userId: user.id } : null;
}

/**
 * Everything the My Income page renders — T58–T62, T66, T69.
 *
 * Which sessions are paid is the payout eligibility rule in
 * lib/payouts/eligibility.ts — the one admin pays by: QR-verified (T58), or an
 * attendance / no-show / late-cancellation report an admin approved (Agreement
 * §7.2, §8.2). A session on hold (§7.4) is listed with its reason but left out
 * of the total; open offsets (§7.5) are shown as what the next payment loses.
 */
export async function fetchIncome(): Promise<IncomeSummary | null> {
  const practitioner = await currentPractitioner();
  if (!practitioner) return null;

  const locale = (await getLocale()) as Locale;
  const { period, isApprovalWindow } = resolveCurrentPeriod();
  const admin = createAdminClient();

  const [{ data: business }, { data: bookings }, { data: invoices }, settings, offsets] = await Promise.all([
    admin
      .from("practitioner_bank_details")
      .select("business_number, vat_status, bank_name, bank_account_number, bank_branch_number, bank_number")
      .eq("practitioner_id", practitioner.profileId)
      .maybeSingle(),
    whereEarned(
      admin
        .from("bookings")
        .select(`id, scheduled_date, price_at_booking, patient_package_id, ${PAYOUT_ELIGIBILITY_COLUMNS}, users!patient_id ( full_name ), treatment_domains ( name, name_en )`)
        .eq("practitioner_id", practitioner.profileId)
    )
      .gte("scheduled_date", period.start)
      .lte("scheduled_date", period.end)
      .order("scheduled_date", { ascending: true }),
    admin
      .from("practitioner_invoices")
      .select("id, period_start, period_end, sessions, amount, status, paid_at")
      .eq("practitioner_id", practitioner.profileId)
      .order("period_start", { ascending: false }),
    fetchPayoutSettings(),
    fetchOffsetsFor(practitioner.profileId, 20),
  ]);

  // The same rule admin pays by: the price less Heali's commission and its VAT,
  // or the fixed package-session amount.
  const vatStatus = vatStatusOf(business?.vat_status);
  const sessions: IncomeSession[] = (bookings ?? []).map((b: Record<string, unknown>) => {
    const patient = b.users as unknown as { full_name: string | null } | null;
    const domain = b.treatment_domains as unknown as LocalisableName | null;
    const amounts = payoutBreakdown(b, settings, vatStatus);
    const onHold = Boolean(b.payout_held_at);
    return {
      id: b.id as string,
      date: b.scheduled_date as string,
      patientName: patient?.full_name ?? "—",
      // The therapist reads their own income table, so their language wins.
      treatmentType: localisedName(domain, locale) || "—",
      price: amounts.price,
      fromPackage: amounts.fromPackage,
      amount: amounts.payout,
      basis: earnedBasis(b) ?? "qr",
      onHold,
      holdReason: onHold ? ((b.payout_hold_reason as string) ?? null) : null,
    };
  });

  const payable = sessions.filter((s) => !s.onHold);
  const totalAmount = Number(payable.reduce((sum, s) => sum + s.amount, 0).toFixed(2));
  const heldAmount = Number(
    sessions.filter((s) => s.onHold).reduce((sum, s) => sum + s.amount, 0).toFixed(2)
  );
  // Open ones first (oldest first — the order they're deducted in), then history.
  const openOffsets = offsets.filter((o) => !o.appliedAt && !o.releasedAt).reverse();
  const closedOffsets = offsets.filter((o) => o.appliedAt || o.releasedAt);
  const current = (invoices ?? []).find((i) => i.period_start === period.start);

  const bankComplete = Boolean(
    business?.bank_name &&
      business?.bank_account_number &&
      business?.bank_branch_number &&
      business?.bank_number
  );

  return {
    period,
    businessNumber: (business?.business_number as string) ?? "",
    vatStatus: (business?.vat_status as string) ?? "",
    bankComplete,
    sessions,
    totalAmount,
    payableCount: payable.length,
    heldAmount,
    offsets: [...openOffsets, ...closedOffsets],
    openOffsetTotal: Number(openOffsets.reduce((sum, o) => sum + o.amount, 0).toFixed(2)),
    commissionPercent: settings.commissionPercent,
    packageSessionPayout: settings.packageSessionPayout,
    invoiceStatus: ((current?.status as InvoiceStatus) ?? "draft"),
    isApprovalWindow,
    approvalDeadline: approvalDeadline(period),
    history: (invoices ?? [])
      // The period on screen belongs to the invoice block above, not history.
      .filter((i) => i.period_start !== period.start)
      .map((i: Record<string, unknown>) => {
        return {
          id: i.id as string,
          period: periodFromIso(i.period_start as string),
          sessions: Number(i.sessions) || 0,
          amount: Number(i.amount) || 0,
          status: i.status as InvoiceStatus,
          paidAt: (i.paid_at as string) ?? null,
        };
      }),
  };
}

/** T59 — the business number, saved inline without leaving the page. */
export async function saveBusinessNumber(businessNumber: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const practitioner = await currentPractitioner();
  if (!practitioner) return { success: false, error: t("noPermission") };

  const value = businessNumber.trim();
  if (!/^\d{8,9}$/.test(value)) {
    return { success: false, error: t("businessNumberFormat") };
  }

  const admin = createAdminClient();
  const { error } = await admin.from("practitioner_bank_details").upsert(
    {
      practitioner_id: practitioner.profileId,
      business_number: value,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "practitioner_id" }
  );

  if (error) {
    console.error("[saveBusinessNumber] upsert failed:", error);
    return { success: false, error: t("businessNumberSaveFailed") };
  }
  return { success: true };
}

/**
 * T63 / T68 — approve the auto-generated invoice and send it to admin.
 *
 * The session count and amount are recomputed here rather than taken from the
 * client: this is the number Heali pays out on, so it is derived server-side
 * from the payable bookings (lib/payouts/eligibility.ts — held ones excluded)
 * at the moment of approval and then frozen.
 */
export async function approveInvoice(): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const practitioner = await currentPractitioner();
  if (!practitioner) return { success: false, error: t("noPermission") };

  const { period } = resolveCurrentPeriod();
  const admin = createAdminClient();

  const { data: business } = await admin
    .from("practitioner_bank_details")
    .select("business_number, bank_name, bank_account_number, bank_branch_number, bank_number")
    .eq("practitioner_id", practitioner.profileId)
    .maybeSingle();

  if (!business?.business_number) {
    return { success: false, error: t("businessNumberRequiredForInvoice") };
  }
  // T70 — a missing bank field would produce an invoice Heali can't pay.
  if (
    !business.bank_name ||
    !business.bank_account_number ||
    !business.bank_branch_number ||
    !business.bank_number
  ) {
    return { success: false, error: t("completeBankDetailsFirst") };
  }

  const [{ data: bookings }, { data: vatRow }, settings] = await Promise.all([
    wherePayable(
      admin
        .from("bookings")
        .select("price_at_booking, patient_package_id")
        .eq("practitioner_id", practitioner.profileId)
    )
      .gte("scheduled_date", period.start)
      .lte("scheduled_date", period.end),
    admin
      .from("practitioner_bank_details")
      .select("vat_status")
      .eq("practitioner_id", practitioner.profileId)
      .maybeSingle(),
    fetchPayoutSettings(),
  ]);

  const sessions = bookings?.length ?? 0;
  if (sessions === 0) {
    return { success: false, error: t("noVerifiedSessionsInPeriod") };
  }
  const vatStatus = vatStatusOf(vatRow?.vat_status);
  const amount = Number(
    (bookings ?? []).reduce((sum, b) => sum + payoutForBooking(b, settings, vatStatus), 0).toFixed(2)
  );

  const { error } = await admin.from("practitioner_invoices").upsert(
    {
      practitioner_id: practitioner.profileId,
      period_start: period.start,
      period_end: period.end,
      sessions,
      amount,
      status: "pending_approval",
      submitted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "practitioner_id,period_start" }
  );

  if (error) {
    console.error("[approveInvoice] upsert failed:", error);
    return { success: false, error: t("invoiceSubmitFailed") };
  }

  // T63 — the invoice lands with admin as a notification, not just a row.
  const { data: admins } = await admin.from("users").select("id, email").eq("role", "admin");
  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("display_name")
    .eq("id", practitioner.profileId)
    .maybeSingle();
  // Null rather than a Hebrew fallback: this row is read by an admin who may be
  // in English, and the panel supplies its own localised default for a missing
  // name. The email below keeps its own fallback, which follows the recipient.
  const name = (profile?.display_name as string) ?? null;

  if (admins && admins.length > 0) {
    await admin.from("notifications").insert(
      admins.map((a: { id: string }) => ({
        user_id: a.id,
        type: "invoice_submitted",
        payload: {
          practitionerId: practitioner.profileId,
          name,
          // The ISO start, not a label: one row is read by every admin, and
          // they do not all read the same language. The panel formats it.
          periodStart: period.start,
          amount,
        },
      }))
    );
    // The Heali team is a roster, not one address — resolve every admin's
    // language in a single lookup rather than one query per recipient.
    const adminEmails: string[] = admins
      .filter((a: { email: string | null }) => a.email)
      .map((a: { email: string }) => a.email);
    const adminLocales = await localesForEmails(adminEmails);

    await Promise.all(
      adminEmails.map((adminEmail) => {
        const adminLocale = adminLocales.get(adminEmail.trim().toLowerCase()) ?? "he";
        const inHebrew = adminLocale !== "en";
        // `name` above carries the Hebrew fallback the notification payload is
        // stored with; the email needs one the reader understands.
        const sender = (profile?.display_name as string) ?? (inHebrew ? "מטפל" : "Therapist");
        const periodLabel = formatPeriodLabel(period, adminLocale);
        return sendEmail({
          to: adminEmail,
          subject: inHebrew
            ? `חשבונית לאישור — ${sender}, ${periodLabel}`
            : `Invoice awaiting approval — ${sender}, ${periodLabel}`,
          html: `<div dir="${emailDirection(adminLocale)}" style="font-family: Arial, sans-serif;">
              <p>${
                inHebrew
                  ? `${sender} אישר/ה חשבונית לתקופה ${periodLabel}.`
                  : `${sender} approved an invoice for ${periodLabel}.`
              }</p>
              <p><strong>${inHebrew ? "פגישות מאומתות:" : "Verified sessions:"}</strong> ${sessions}</p>
              <p><strong>${inHebrew ? "סכום:" : "Amount:"}</strong> ₪${amount}</p>
            </div>`,
        });
      })
    );
  }

  return { success: true };
}
