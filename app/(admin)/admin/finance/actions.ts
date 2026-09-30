"use server";

import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { localisedName } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import {
  fetchPayoutSettings,
  fetchVatStatuses,
  payoutDueDate,
  payoutForBooking,
  writePayoutSettings,
  type PayoutSettings,
} from "@/lib/payouts/amounts";
import { PAYOUT_ELIGIBILITY_COLUMNS, isPayable } from "@/lib/payouts/eligibility";

/**
 * The financial dashboard — admin requirements, 2026-09 (section 3).
 *
 * One read of bookings, packages, B2B sends and therapists, folded into the
 * figures the spec asks for: money in over a date range, what Heali owes
 * therapists and when (they're paid "שוטף + X"), and the operational numbers
 * — therapists per city, busiest and quietest therapists, busiest treatments.
 */

export interface FinanceOverview {
  settings: PayoutSettings;
  /** The terms the projections below were computed with (may be a what-if). */
  projectionTermsDays: number;
  revenue: {
    bookings: number;
    packages: number;
    business: number;
    total: number;
    /** Payouts earned by therapists for sessions in the range. */
    therapistCost: number;
    net: number;
    bookingCount: number;
  };
  thisMonth: {
    /** Sessions scheduled this calendar month that weren't cancelled or declined. */
    treatments: number;
    /** Unpaid payouts falling due this month, overdue ones included. */
    payoutsDue: number;
    payoutsDueSessions: number;
    overdue: number;
  };
  /** Per due month: what is owed for completed sessions, and what upcoming ones will add. */
  projections: {
    dueMonth: string;
    owed: number;
    owedSessions: number;
    expected: number;
    expectedSessions: number;
  }[];
  citiesByTherapists: { city: string; count: number }[];
  citiesByBookings: { city: string; count: number }[];
  treatmentTypes: { domains: number; specialties: number };
  topTherapists: { id: string; name: string; bookings: number }[];
  leastTherapists: { id: string; name: string; bookings: number }[];
  topTreatments: { name: string; bookings: number }[];
}

const LIVE_STATUSES = ["requested", "pending_practitioner_approval", "confirmed", "completed"];
const round2 = (n: number) => Math.round(n * 100) / 100;
const inRange = (date: string | null | undefined, from: string, to: string) =>
  !!date && date.slice(0, 10) >= from && date.slice(0, 10) <= to;

function countBy<T>(items: T[], key: (item: T) => string | null): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    if (k) map.set(k, (map.get(k) ?? 0) + 1);
  }
  return map;
}

const sortedCounts = (map: Map<string, number>) =>
  [...map.entries()]
    .map(([city, count]) => ({ city, count }))
    .sort((a, b) => b.count - a.count || a.city.localeCompare(b.city));

export async function fetchFinanceOverview(params: {
  from: string;
  to: string;
  /** "What if we paid on net+X?" — recomputes the projections only. */
  termsDaysOverride?: number | null;
}): Promise<FinanceOverview> {
  await requireAdmin();
  const locale = (await getLocale()) as Locale;
  const admin = createAdminClient();
  const [settings, vatStatuses] = await Promise.all([fetchPayoutSettings(), fetchVatStatuses()]);
  // A package session pays a VAT-registered therapist more, so every amount
  // below is worked out with that therapist's own VAT status.
  const owe = (b: Record<string, unknown>) =>
    payoutForBooking(b, settings, vatStatuses.get(b.practitioner_id as string) ?? "unknown");
  const projectionTermsDays =
    params.termsDaysOverride != null && Number.isFinite(params.termsDaysOverride)
      ? Math.max(0, Math.round(params.termsDaysOverride))
      : settings.payoutTermsDays;
  const { from, to } = params;

  const [
    { data: bookings },
    { data: profiles },
    { data: domains },
    { count: specialtyCount },
    { data: ownedPackages },
    { data: gifts },
    { data: orgSends },
    { data: retainerCharges },
  ] = await Promise.all([
    admin
      .from("bookings")
      .select(`id, status, payment_status, price_at_booking, patient_package_id, scheduled_date, paid_out_at, practitioner_id, domain_id, ${PAYOUT_ELIGIBILITY_COLUMNS}`),
    admin
      .from("practitioner_profiles")
      .select("id, city, clinic_cities, display_name, verification_status, users!inner ( full_name )"),
    admin.from("treatment_domains").select("id, name, name_en, is_active"),
    admin.from("specialties").select("id", { count: "exact", head: true }).eq("is_active", true),
    admin.from("patient_packages").select("source, total_sessions, price_per_session, created_at"),
    admin.from("package_gifts").select("sessions, price_per_session, created_at"),
    admin.from("org_gift_sends").select("total_amount, sent_at").not("sent_at", "is", null),
    admin.from("org_retainer_charges").select("amount, status, charged_at, created_at"),
  ]);

  const allBookings = (bookings ?? []) as Record<string, unknown>[];
  // What a therapist is owed follows the payout eligibility rule
  // (lib/payouts/eligibility.ts): QR-verified or an approved report, never a
  // therapist cancellation or an expired request, and not while on hold.
  const payable = (b: Record<string, unknown>) => isPayable(b);

  // ── Revenue over the range ───────────────────────────────────────────
  const rangeBookings = allBookings.filter((b) => inRange(b.scheduled_date as string, from, to));
  // Card-paid sessions only: a package session's money came in when the
  // package was sold, and counting it again here would double it.
  const bookingRevenue = rangeBookings
    .filter(
      (b) =>
        ["confirmed", "completed"].includes(b.status as string) &&
        b.payment_status === "charged" &&
        !b.patient_package_id
    )
    .reduce((s, b) => s + (Number(b.price_at_booking) || 0), 0);
  // Packages bought for oneself, plus gifts (a claimed gift becomes a
  // patient_packages row with source "gift", which must not count twice).
  const packageRevenue =
    (ownedPackages ?? [])
      .filter((p) => p.source === "self" && inRange(p.created_at as string, from, to))
      .reduce((s, p) => s + Number(p.total_sessions) * Number(p.price_per_session), 0) +
    (gifts ?? [])
      .filter((g) => inRange(g.created_at as string, from, to))
      .reduce((s, g) => s + Number(g.sessions) * Number(g.price_per_session), 0);
  const businessRevenue =
    (orgSends ?? [])
      .filter((s) => inRange(s.sent_at as string, from, to))
      .reduce((s, o) => s + (Number(o.total_amount) || 0), 0) +
    (retainerCharges ?? [])
      .filter(
        (c) =>
          !["failed", "pending", "cancelled", "canceled"].includes(c.status as string) &&
          inRange((c.charged_at as string) ?? (c.created_at as string), from, to)
      )
      .reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const therapistCost = rangeBookings
    .filter(payable)
    .reduce((s, b) => s + owe(b), 0);
  const totalRevenue = bookingRevenue + packageRevenue + businessRevenue;

  // ── This month ───────────────────────────────────────────────────────
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthEnd = payoutDueDate(today, 0); // last day of this month
  const treatmentsThisMonth = allBookings.filter(
    (b) => inRange(b.scheduled_date as string, monthStart, monthEnd) && LIVE_STATUSES.includes(b.status as string)
  ).length;

  const unpaid = allBookings.filter((b) => payable(b) && !b.paid_out_at);
  let payoutsDue = 0;
  let payoutsDueSessions = 0;
  let overdue = 0;
  for (const b of unpaid) {
    const due = payoutDueDate(b.scheduled_date as string, settings.payoutTermsDays);
    if (due <= monthEnd) {
      payoutsDue += owe(b);
      payoutsDueSessions += 1;
      if (due < today) overdue += owe(b);
    }
  }

  // ── Projections by due month ─────────────────────────────────────────
  const projections = new Map<string, FinanceOverview["projections"][number]>();
  const bucket = (month: string) => {
    const existing = projections.get(month);
    if (existing) return existing;
    const fresh = { dueMonth: month, owed: 0, owedSessions: 0, expected: 0, expectedSessions: 0 };
    projections.set(month, fresh);
    return fresh;
  };
  for (const b of unpaid) {
    const entry = bucket(payoutDueDate(b.scheduled_date as string, projectionTermsDays).slice(0, 7));
    entry.owed += owe(b);
    entry.owedSessions += 1;
  }
  // Confirmed sessions still to come will be owed once they happen.
  for (const b of allBookings) {
    if (b.status !== "confirmed" || (b.scheduled_date as string) < today) continue;
    const entry = bucket(payoutDueDate(b.scheduled_date as string, projectionTermsDays).slice(0, 7));
    entry.expected += owe(b);
    entry.expectedSessions += 1;
  }

  // ── Operational metrics ──────────────────────────────────────────────
  const approved = ((profiles ?? []) as Record<string, unknown>[]).filter(
    (p) => p.verification_status === "approved"
  );
  const cityOfProfile = new Map<string, string>();
  const therapistCities = new Map<string, number>();
  for (const p of approved) {
    const cities = new Set(
      [p.city as string, ...(((p.clinic_cities as string[]) ?? []))].filter(Boolean)
    );
    for (const city of cities) therapistCities.set(city, (therapistCities.get(city) ?? 0) + 1);
    if (p.city) cityOfProfile.set(p.id as string, p.city as string);
  }

  const liveInRange = rangeBookings.filter((b) => LIVE_STATUSES.includes(b.status as string));
  const bookingCities = countBy(liveInRange, (b) => cityOfProfile.get(b.practitioner_id as string) ?? null);

  const perTherapist = countBy(liveInRange, (b) => b.practitioner_id as string);
  const nameOf = (p: Record<string, unknown>) =>
    (p.display_name as string) || (p.users as { full_name: string } | null)?.full_name || "—";
  // Every approved therapist, so "least booked" includes the ones with none.
  const therapistRanking = approved
    .map((p) => ({ id: p.id as string, name: nameOf(p), bookings: perTherapist.get(p.id as string) ?? 0 }))
    .sort((a, b) => b.bookings - a.bookings || a.name.localeCompare(b.name));

  const domainName = new Map(
    (domains ?? []).map((d) => [d.id as string, localisedName(d as { name: string; name_en?: string | null }, locale)])
  );
  const perDomain = countBy(liveInRange, (b) => (b.domain_id as string) ?? null);
  const topTreatments = [...perDomain.entries()]
    .map(([id, bookings]) => ({ name: domainName.get(id) ?? "—", bookings }))
    .sort((a, b) => b.bookings - a.bookings)
    .slice(0, 8);

  return {
    settings,
    projectionTermsDays,
    revenue: {
      bookings: round2(bookingRevenue),
      packages: round2(packageRevenue),
      business: round2(businessRevenue),
      total: round2(totalRevenue),
      therapistCost: round2(therapistCost),
      net: round2(totalRevenue - therapistCost),
      bookingCount: liveInRange.length,
    },
    thisMonth: {
      treatments: treatmentsThisMonth,
      payoutsDue: round2(payoutsDue),
      payoutsDueSessions,
      overdue: round2(overdue),
    },
    projections: [...projections.values()]
      .map((p) => ({ ...p, owed: round2(p.owed), expected: round2(p.expected) }))
      .sort((a, b) => a.dueMonth.localeCompare(b.dueMonth)),
    citiesByTherapists: sortedCounts(therapistCities),
    citiesByBookings: sortedCounts(bookingCities),
    treatmentTypes: {
      domains: (domains ?? []).filter((d) => d.is_active).length,
      specialties: specialtyCount ?? 0,
    },
    topTherapists: therapistRanking.slice(0, 5),
    leastTherapists: [...therapistRanking].reverse().slice(0, 5),
    topTreatments,
  };
}

export async function saveFinanceSettings(
  settings: PayoutSettings
): Promise<{ success: boolean; error?: string }> {
  await requireAdmin();
  const t = await getTranslations("adminPanel.finance");
  const commission = Number(settings.commissionPercent);
  const vat = Number(settings.vatPercent);
  const packagePayout = Number(settings.packageSessionPayout);
  const terms = Number(settings.payoutTermsDays);
  if (!Number.isFinite(commission) || commission < 0 || commission > 100) {
    return { success: false, error: t("errorCommission") };
  }
  if (!Number.isFinite(vat) || vat < 0 || vat > 100) {
    return { success: false, error: t("errorVat") };
  }
  if (!Number.isFinite(packagePayout) || packagePayout < 0) {
    return { success: false, error: t("errorPackagePayout") };
  }
  if (!Number.isInteger(terms) || terms < 0 || terms > 365) {
    return { success: false, error: t("errorTerms") };
  }
  const ok = await writePayoutSettings({
    commissionPercent: commission,
    vatPercent: vat,
    packageSessionPayout: packagePayout,
    payoutTermsDays: terms,
  });
  return ok ? { success: true } : { success: false, error: t("errorSave") };
}
