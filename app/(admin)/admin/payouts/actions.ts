"use server";

import ExcelJS from "exceljs";
import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { localisedName } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import {
  PAYABLE_BOOKING_STATUS,
  PAYABLE_PAYMENT_STATUSES,
  fetchPayoutSettings,
  payoutBreakdown,
  payoutDueDate,
  vatStatusOf,
  type VatStatus,
} from "@/lib/payouts/amounts";

/**
 * Payouts — admin requirements, 2026-09 (section 4): everyone Heali has to pay,
 * organised by the month the treatments happened ("treatments performed in
 * August"), marked paid session by session, and exportable to Excel.
 *
 * Amounts follow the payout rule in lib/payouts/amounts.ts — the price less
 * Heali's commission and its VAT, or the fixed package-session amount (plus VAT
 * for a VAT-registered therapist) — never the full session price.
 */

export interface PayoutSession {
  bookingId: string;
  patientName: string;
  scheduledDate: string;
  domainName: string;
  price: number;
  /** Heali's commission including its VAT; zero for a package session. */
  commission: number;
  /** VAT added to the therapist's amount (package session, VAT-registered). */
  vat: number;
  payout: number;
  paidWithPackage: boolean;
  dueDate: string;
  paidOutAt: string | null;
}

export interface PayoutTherapistGroup {
  practitionerId: string;
  practitionerName: string;
  vatStatus: VatStatus;
  bankName: string;
  bankNumber: string;
  bankBranchNumber: string;
  bankAccountNumber: string;
  sessions: PayoutSession[];
  owed: number;
  paid: number;
}

export interface PayoutMonthGroup {
  /** YYYY-MM — the month the treatments were performed in. */
  month: string;
  therapists: PayoutTherapistGroup[];
  owed: number;
  paid: number;
}

export interface PayoutsView {
  months: PayoutMonthGroup[];
  /** Every treatment month that has payable sessions, newest first. */
  availableMonths: string[];
  termsDays: number;
  commissionPercent: number;
  vatPercent: number;
}

interface ActionResult {
  success: boolean;
  error?: string;
}

function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

async function loadPayouts(month: string, includePaid: boolean): Promise<PayoutsView> {
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;
  const settings = await fetchPayoutSettings();

  let query = admin
    .from("bookings")
    .select(`
      id, practitioner_id, price_at_booking, patient_package_id, scheduled_date, paid_out_at, domain_id,
      patient:users ( full_name ),
      practitioner_profiles!inner ( display_name, users!inner ( full_name ) )
    `)
    .eq("status", PAYABLE_BOOKING_STATUS)
    .in("payment_status", [...PAYABLE_PAYMENT_STATUSES])
    .order("scheduled_date", { ascending: true });
  if (month) {
    const { from, to } = monthBounds(month);
    query = query.gte("scheduled_date", from).lte("scheduled_date", to);
  }
  if (!includePaid) query = query.is("paid_out_at", null);

  const [{ data: bookings }, { data: allMonths }, { data: domains }] = await Promise.all([
    query,
    admin
      .from("bookings")
      .select("scheduled_date, paid_out_at")
      .eq("status", PAYABLE_BOOKING_STATUS)
      .in("payment_status", [...PAYABLE_PAYMENT_STATUSES]),
    admin.from("treatment_domains").select("id, name, name_en"),
  ]);
  const rows = (bookings ?? []) as Record<string, unknown>[];

  // Bank details and VAT status live in an admin-only table. The VAT status
  // decides the amount, so it is read before anything is summed.
  const ids = [...new Set(rows.map((r) => r.practitioner_id as string))];
  const { data: banks } =
    ids.length > 0
      ? await admin
          .from("practitioner_bank_details")
          .select("practitioner_id, vat_status, bank_name, bank_account_number, bank_branch_number, bank_number")
          .in("practitioner_id", ids)
      : { data: [] };
  const bankById = new Map((banks ?? []).map((b) => [b.practitioner_id as string, b]));

  const domainName = new Map(
    (domains ?? []).map((d) => [d.id as string, localisedName(d as { name: string; name_en?: string | null }, locale)])
  );

  const months = new Map<string, PayoutMonthGroup>();
  for (const row of rows) {
    const monthKey = (row.scheduled_date as string).slice(0, 7);
    const group =
      months.get(monthKey) ??
      (() => {
        const fresh: PayoutMonthGroup = { month: monthKey, therapists: [], owed: 0, paid: 0 };
        months.set(monthKey, fresh);
        return fresh;
      })();

    const profile = row.practitioner_profiles as unknown as {
      display_name: string | null;
      users: { full_name: string };
    };
    const practitionerId = row.practitioner_id as string;
    let therapist = group.therapists.find((t) => t.practitionerId === practitionerId);
    if (!therapist) {
      const bank = bankById.get(practitionerId);
      therapist = {
        practitionerId,
        practitionerName: profile.users?.full_name || profile.display_name || "—",
        vatStatus: vatStatusOf(bank?.vat_status),
        bankName: (bank?.bank_name as string) ?? "",
        bankNumber: (bank?.bank_number as string) ?? "",
        bankBranchNumber: (bank?.bank_branch_number as string) ?? "",
        bankAccountNumber: (bank?.bank_account_number as string) ?? "",
        sessions: [],
        owed: 0,
        paid: 0,
      };
      group.therapists.push(therapist);
    }

    const amounts = payoutBreakdown(row, settings, therapist.vatStatus);
    const paidOutAt = (row.paid_out_at as string) ?? null;
    therapist.sessions.push({
      bookingId: row.id as string,
      patientName: (row.patient as { full_name: string } | null)?.full_name ?? "—",
      scheduledDate: row.scheduled_date as string,
      domainName: domainName.get(row.domain_id as string) ?? "—",
      price: amounts.price,
      commission: round2(amounts.commission + amounts.commissionVat),
      vat: amounts.vat,
      payout: amounts.payout,
      paidWithPackage: amounts.fromPackage,
      dueDate: payoutDueDate(row.scheduled_date as string, settings.payoutTermsDays),
      paidOutAt,
    });
    if (paidOutAt) {
      therapist.paid += amounts.payout;
      group.paid += amounts.payout;
    } else {
      therapist.owed += amounts.payout;
      group.owed += amounts.payout;
    }
  }

  const sortedMonths = [...months.values()]
    .map((m) => ({
      ...m,
      owed: round2(m.owed),
      paid: round2(m.paid),
      therapists: m.therapists
        .map((t) => ({ ...t, owed: round2(t.owed), paid: round2(t.paid) }))
        .sort((a, b) => b.owed - a.owed || a.practitionerName.localeCompare(b.practitionerName)),
    }))
    .sort((a, b) => b.month.localeCompare(a.month));

  const availableMonths = [
    ...new Set(
      ((allMonths ?? []) as { scheduled_date: string; paid_out_at: string | null }[])
        .filter((b) => includePaid || !b.paid_out_at)
        .map((b) => b.scheduled_date.slice(0, 7))
    ),
  ].sort((a, b) => b.localeCompare(a));

  return {
    months: sortedMonths,
    availableMonths,
    termsDays: settings.payoutTermsDays,
    commissionPercent: settings.commissionPercent,
    vatPercent: settings.vatPercent,
  };
}

/** `month` is YYYY-MM, or "" for every month. */
export async function fetchPayouts(params: { month: string; includePaid: boolean }): Promise<PayoutsView> {
  await requireAdmin();
  return loadPayouts(params.month, params.includePaid);
}

/**
 * Mark sessions paid (or undo it). Per session, so a therapist can be paid for
 * part of a month; the page offers "the whole therapist" and "the whole month"
 * as shortcuts over the same call.
 */
export async function setSessionsPaid(bookingIds: string[], paid: boolean): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  if (bookingIds.length === 0) return { success: false, error: t("noSessionsToMark") };
  const admin = createAdminClient();
  const { error } = await admin
    .from("bookings")
    .update({ paid_out_at: paid ? new Date().toISOString() : null })
    .in("id", bookingIds);
  if (error) return { success: false, error: t("payoutMarkFailed") };
  return { success: true };
}

/**
 * The payables list as an Excel workbook, one row per session, laid out
 * right-to-left for a Hebrew reader. Returned base64-encoded for the browser
 * to save.
 */
export async function exportPayoutsXlsx(params: {
  month: string;
  includePaid: boolean;
}): Promise<{ filename: string; base64: string }> {
  await requireAdmin();
  const tx = await getTranslations("adminPanel.payouts");
  const locale = (await getLocale()) as Locale;
  const view = await loadPayouts(params.month, params.includePaid);

  const vatLabel: Record<VatStatus, string> = {
    exempt: tx("vatExempt"),
    registered: tx("vatRegistered"),
    unknown: tx("vatUnknown"),
  };

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Heali";
  const sheet = workbook.addWorksheet(tx("sheetName"), {
    views: [{ rightToLeft: locale !== "en" }],
  });
  sheet.columns = [
    { header: tx("xTreatmentMonth"), key: "month", width: 14 },
    { header: tx("xTherapist"), key: "therapist", width: 22 },
    { header: tx("xVatStatus"), key: "vatStatus", width: 14 },
    { header: tx("xPatient"), key: "patient", width: 22 },
    { header: tx("xDate"), key: "date", width: 13 },
    { header: tx("xTreatment"), key: "treatment", width: 20 },
    { header: tx("xPaidWith"), key: "paidWith", width: 12 },
    { header: tx("xPrice"), key: "price", width: 11 },
    { header: tx("xCommission"), key: "commission", width: 16 },
    { header: tx("xVat"), key: "vat", width: 11 },
    { header: tx("xPayout"), key: "payout", width: 13 },
    { header: tx("xDue"), key: "due", width: 13 },
    { header: tx("xPaidOut"), key: "paidOut", width: 13 },
    { header: tx("xBank"), key: "bank", width: 12 },
    { header: tx("xBranch"), key: "branch", width: 10 },
    { header: tx("xAccount"), key: "account", width: 16 },
  ];
  sheet.getRow(1).font = { bold: true };

  for (const month of view.months) {
    for (const therapist of month.therapists) {
      for (const s of therapist.sessions) {
        sheet.addRow({
          month: month.month,
          therapist: therapist.practitionerName,
          vatStatus: vatLabel[therapist.vatStatus],
          patient: s.patientName,
          date: s.scheduledDate,
          treatment: s.domainName,
          paidWith: s.paidWithPackage ? tx("xPackage") : tx("xCard"),
          price: s.price,
          commission: s.commission,
          vat: s.vat,
          payout: s.payout,
          due: s.dueDate,
          paidOut: s.paidOutAt ? s.paidOutAt.slice(0, 10) : "",
          bank: therapist.bankName || therapist.bankNumber,
          branch: therapist.bankBranchNumber,
          account: therapist.bankAccountNumber,
        });
      }
    }
  }
  for (const key of ["price", "commission", "vat", "payout"]) {
    sheet.getColumn(key).numFmt = "#,##0.00";
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return {
    filename: `heali-payouts-${params.month || "all"}.xlsx`,
    base64: Buffer.from(buffer as ArrayBuffer).toString("base64"),
  };
}
