"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLocale, getTranslations } from "next-intl/server";
import { israelWallClockToUtc } from "@/lib/availability/app-time";
import { AWAITING_APPROVAL_STATUSES, deriveLifecycleLabel } from "@/lib/bookings/lifecycle";
import { deriveBookingStatus } from "@/lib/bookings/derive-status";
import { fetchBookingExtras } from "@/lib/bookings/booking-extras";
import { PAYOUT_ELIGIBILITY_COLUMNS, isEarned } from "@/lib/payouts/eligibility";
import { fetchPayoutSettings, fetchVatStatuses, payoutForBooking } from "@/lib/payouts/amounts";
import { TAXONOMY_NAME_COLUMNS, localisedNameMap } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import type { RecentBooking } from "./actions";

/**
 * The therapist dashboard's numbers and the lists behind them — PRD §10.
 *
 *   "Dashboard provides KPIs and drilldowns (each metric opens a detailed
 *    list): total treatments; upcoming; completed: paid / pending payout;
 *    canceled; revenue: paid / pending payout. Filters: by date, by patient."
 *
 * What counts as what, in one place so the numbers and the lists they open
 * can't disagree:
 *   - total      every booking in the filter, whatever its state;
 *   - upcoming   awaiting approval or confirmed, and not started yet;
 *   - completed  closed as having taken place — by the QR scan or an
 *                admin-approved attendance / no-show report — split by whether
 *                Heali has paid it out (`paid_out_at`);
 *   - canceled   cancelled (by anyone, including a lapsed request) or declined;
 *   - revenue    what Heali owes the therapist: the payout eligibility rule
 *                (lib/payouts/eligibility.ts) for WHICH sessions, the payout
 *                amount rule (lib/payouts/amounts.ts) for HOW MUCH — the same
 *                two rules the admin pays by and the income page shows — split
 *                by `paid_out_at`. A late cancellation that pays is revenue
 *                while still being a cancelled session.
 *
 * The lists are paginated on the server, so none of them stops at the ten
 * most recent bookings the old table held. Requests waiting for approval, and
 * past sessions waiting for a report, are listed separately and whole —
 * ignoring the filters — because they need an answer and must never drop off.
 */

export type DashboardKpi =
  | "total"
  | "upcoming"
  | "completed"
  | "completedPaid"
  | "completedPending"
  | "canceled"
  | "revenue"
  | "revenuePaid"
  | "revenuePending";

const KPIS: readonly DashboardKpi[] = [
  "total",
  "upcoming",
  "completed",
  "completedPaid",
  "completedPending",
  "canceled",
  "revenue",
  "revenuePaid",
  "revenuePending",
];

export interface DashboardFilters {
  /** YYYY-MM-DD, inclusive, on the session date. */
  from?: string;
  /** YYYY-MM-DD, inclusive. */
  to?: string;
  /** Part of the patient's name. */
  patient?: string;
}

export interface DashboardKpis {
  total: number;
  /** Distinct patients among `total`. */
  patients: number;
  upcoming: number;
  completed: number;
  completedPaid: number;
  completedPending: number;
  canceled: number;
  /** ₪ Heali has paid out for sessions in the filter. */
  revenuePaid: number;
  /** ₪ earned and not yet paid out — including any held (Agreement §7.4). */
  revenuePending: number;
}

export interface DashboardBooking extends RecentBooking {
  /** What Heali pays the therapist for this session; null when it isn't earned. */
  payout: number | null;
  /** When Heali paid it out; null while it hasn't. */
  paidOutAt: string | null;
}

export interface DashboardSummary {
  practitionerName: string;
  kpis: DashboardKpis;
  /** Every request waiting for the therapist, soonest session first. */
  pendingApprovals: DashboardBooking[];
  /**
   * Past confirmed sessions the QR didn't verify and the therapist hasn't
   * reported on (Terms §6.2 / Agreement §7.2), oldest first.
   */
  awaitingReport: DashboardBooking[];
}

export interface DashboardBookingsPage {
  rows: DashboardBooking[];
  /** Matching bookings across all pages. */
  total: number;
  page: number;
  pageSize: number;
}

const EMPTY_KPIS: DashboardKpis = {
  total: 0,
  patients: 0,
  upcoming: 0,
  completed: 0,
  completedPaid: 0,
  completedPending: 0,
  canceled: 0,
  revenuePaid: 0,
  revenuePending: 0,
};

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
/** PostgREST returns at most this many rows per request, so reads page through. */
const READ_CHUNK = 1000;
/** A ceiling on one therapist's history, so a runaway read can't hang the page. */
const MAX_ROWS = 50_000;

const BOOKING_COLUMNS = `
  id, patient_id, scheduled_date, scheduled_time, status, price_at_booking,
  patient_package_id, domain_id, paid_out_at, late_canceled_at,
  ${PAYOUT_ELIGIBILITY_COLUMNS},
  users!patient_id ( full_name )
`;

type Row = Record<string, unknown>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The filters as the server trusts them: well-formed or absent. */
function cleanFilters(filters: DashboardFilters | undefined): Required<DashboardFilters> {
  const date = (v: unknown) => (typeof v === "string" && DATE_RE.test(v) ? v : "");
  return {
    from: date(filters?.from),
    to: date(filters?.to),
    patient: typeof filters?.patient === "string" ? filters.patient.trim().slice(0, 100) : "",
  };
}

async function currentPractitioner(): Promise<{ id: string; userId: string } | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile } = await createAdminClient()
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  return profile ? { id: profile.id as string, userId: user.id } : null;
}

const startsAt = (b: Row) =>
  israelWallClockToUtc(b.scheduled_date as string, String(b.scheduled_time ?? "").slice(0, 5));

const patientName = (b: Row) => (b.users as { full_name: string | null } | null)?.full_name ?? "";

/** Every booking of the therapist in the date range, newest first, paging past PostgREST's cap. */
async function loadBookings(practitionerId: string, filters: Required<DashboardFilters>): Promise<Row[]> {
  const admin = createAdminClient();
  const rows: Row[] = [];
  for (let offset = 0; offset < MAX_ROWS; offset += READ_CHUNK) {
    let query = admin
      .from("bookings")
      .select(BOOKING_COLUMNS)
      .eq("practitioner_id", practitionerId);
    if (filters.from) query = query.gte("scheduled_date", filters.from);
    if (filters.to) query = query.lte("scheduled_date", filters.to);
    const { data, error } = await query
      .order("scheduled_date", { ascending: false })
      .order("scheduled_time", { ascending: false })
      // A unique tie-breaker, so a row can't slip between two chunks.
      .order("id", { ascending: true })
      .range(offset, offset + READ_CHUNK - 1);
    if (error) throw new Error(`[dashboard] bookings read failed: ${error.message}`);
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < READ_CHUNK) break;
  }

  if (!filters.patient) return rows;
  const needle = filters.patient.toLocaleLowerCase();
  return rows.filter((b) => patientName(b).toLocaleLowerCase().includes(needle));
}

/** Which KPIs a booking counts towards. */
function classify(b: Row, now: number) {
  const status = b.status as string;
  const earned = isEarned(b);
  const paid = Boolean(b.paid_out_at);
  const completed = status === "completed";
  return {
    upcoming:
      (status === "confirmed" || (AWAITING_APPROVAL_STATUSES as readonly string[]).includes(status)) &&
      startsAt(b) > now,
    completed,
    completedPaid: completed && paid,
    // "Pending payout" means Heali owes it: completed, earned, not yet paid.
    completedPending: completed && earned && !paid,
    canceled: status === "canceled" || status === "declined",
    revenue: earned,
    revenuePaid: earned && paid,
    revenuePending: earned && !paid,
  };
}

function matchesKpi(kpi: DashboardKpi, b: Row, now: number): boolean {
  if (kpi === "total") return true;
  return classify(b, now)[kpi];
}

/** Payout amounts for earned bookings, by id — the amount rule the admin pays by. */
async function payoutsFor(practitionerId: string, rows: Row[]): Promise<Map<string, number>> {
  const earned = rows.filter((b) => isEarned(b));
  const payouts = new Map<string, number>();
  if (earned.length === 0) return payouts;
  const [settings, vatStatuses] = await Promise.all([
    fetchPayoutSettings(),
    fetchVatStatuses([practitionerId]),
  ]);
  const vat = vatStatuses.get(practitionerId) ?? "unknown";
  for (const b of earned) payouts.set(b.id as string, payoutForBooking(b, settings, vat));
  return payouts;
}

/** Rows as the page renders them: names resolved, lengths and minors attached. */
async function toDashboardRows(
  rows: Row[],
  payouts: Map<string, number>,
  now: number
): Promise<DashboardBooking[]> {
  if (rows.length === 0) return [];
  const locale = (await getLocale()) as Locale;
  const tLabels = await getTranslations("actionLabels");

  const domainIds = [...new Set(rows.map((b) => b.domain_id as string).filter(Boolean))];
  const [{ data: domains }, extras] = await Promise.all([
    domainIds.length > 0
      ? createAdminClient().from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).in("id", domainIds)
      : Promise.resolve({ data: [] }),
    // Terms §4 — session length and who the session is for, read on their own
    // so a failure there can't empty the list (see fetchBookingExtras).
    fetchBookingExtras(rows.map((b) => b.id as string)),
  ]);
  // The therapist's own dashboard — their language, Hebrew when the type has
  // no English name yet.
  const domainNames = localisedNameMap(domains ?? [], locale);

  return rows.map((b) => {
    const id = b.id as string;
    const status = b.status as string;
    return {
      id,
      patientName: patientName(b) || tLabels("patientFallback"),
      patientImage: "",
      domain: domainNames.get(b.domain_id as string) ?? "",
      scheduledDate: b.scheduled_date as string,
      scheduledTime: String(b.scheduled_time ?? "").slice(0, 5),
      // #33 — five display statuses, "verified" derived from the QR scan.
      status: deriveBookingStatus({ status, qrScannedAt: b.qr_scanned_at as string | null }),
      price: Number(b.price_at_booking || 0),
      lifecycle: deriveLifecycleLabel({
        expiredAt: b.expired_at as string | null,
        lateCanceledAt: b.late_canceled_at as string | null,
        practitionerCanceledAt: b.practitioner_canceled_at as string | null,
        outcomeReport: b.outcome_report as string | null,
        outcomeReviewStatus: b.outcome_review_status as string | null,
      }),
      // Terms §6.2 / Agreement §7.2 — mirrors the guard in reportBookingOutcome.
      canReportOutcome:
        status === "confirmed" && !b.qr_scanned_at && !b.outcome_report && startsAt(b) <= now,
      // Agreement §4.4 — mirrors practitionerCancelBooking.
      canCancel: status === "confirmed" && startsAt(b) > now,
      durationMinutes: extras.get(id)?.durationMinutes,
      minor: extras.get(id)?.minor ?? null,
      payout: payouts.get(id) ?? null,
      paidOutAt: (b.paid_out_at as string | null) ?? null,
    };
  });
}

/** KPI figures for the filter, plus the two lists that always show in full. */
export async function fetchDashboardSummary(filters?: DashboardFilters): Promise<DashboardSummary> {
  const practitioner = await currentPractitioner();
  if (!practitioner) {
    return { practitionerName: "", kpis: EMPTY_KPIS, pendingApprovals: [], awaitingReport: [] };
  }
  const admin = createAdminClient();
  const clean = cleanFilters(filters);
  const now = Date.now();

  const [{ data: userRow }, bookings, { data: waiting }, { data: unreported }] = await Promise.all([
    admin.from("users").select("full_name").eq("id", practitioner.userId).maybeSingle(),
    loadBookings(practitioner.id, clean),
    // Every request waiting for an answer, whatever the filters say — one that
    // drops out of view lapses unanswered (Terms §5.2).
    admin
      .from("bookings")
      .select(BOOKING_COLUMNS)
      .eq("practitioner_id", practitioner.id)
      .in("status", [...AWAITING_APPROVAL_STATUSES])
      .order("scheduled_date", { ascending: true })
      .order("scheduled_time", { ascending: true }),
    admin
      .from("bookings")
      .select(BOOKING_COLUMNS)
      .eq("practitioner_id", practitioner.id)
      .eq("status", "confirmed")
      .is("qr_scanned_at", null)
      .is("outcome_report", null)
      .order("scheduled_date", { ascending: true })
      .order("scheduled_time", { ascending: true }),
  ]);

  const payouts = await payoutsFor(practitioner.id, bookings);
  const kpis: DashboardKpis = { ...EMPTY_KPIS };
  const patients = new Set<string>();
  for (const b of bookings) {
    const c = classify(b, now);
    kpis.total += 1;
    patients.add(b.patient_id as string);
    if (c.upcoming) kpis.upcoming += 1;
    if (c.completed) kpis.completed += 1;
    if (c.completedPaid) kpis.completedPaid += 1;
    if (c.completedPending) kpis.completedPending += 1;
    if (c.canceled) kpis.canceled += 1;
    const amount = payouts.get(b.id as string) ?? 0;
    if (c.revenuePaid) kpis.revenuePaid += amount;
    if (c.revenuePending) kpis.revenuePending += amount;
  }
  kpis.patients = patients.size;
  kpis.revenuePaid = Math.round(kpis.revenuePaid * 100) / 100;
  kpis.revenuePending = Math.round(kpis.revenuePending * 100) / 100;

  // Oldest first, so the session waiting longest for its report is on top.
  const awaitingRows = ((unreported ?? []) as Row[]).filter((b) => startsAt(b) <= now);
  const waitingRows = (waiting ?? []) as Row[];
  const listed = await toDashboardRows([...waitingRows, ...awaitingRows], new Map(), now);

  return {
    practitionerName: (userRow?.full_name as string | null) ?? "",
    kpis,
    pendingApprovals: listed.slice(0, waitingRows.length),
    awaitingReport: listed.slice(waitingRows.length),
  };
}

/**
 * One page of the list a KPI opens. Upcoming sessions read soonest first;
 * every other list newest first.
 */
export async function fetchDashboardBookings(
  filters: DashboardFilters | undefined,
  kpi: DashboardKpi,
  page: number,
  pageSize: number = DEFAULT_PAGE_SIZE
): Promise<DashboardBookingsPage> {
  const size = Math.min(Math.max(Math.floor(pageSize) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const practitioner = await currentPractitioner();
  if (!practitioner) return { rows: [], total: 0, page: 1, pageSize: size };
  const safeKpi: DashboardKpi = KPIS.includes(kpi) ? kpi : "total";
  const now = Date.now();

  const matching = (await loadBookings(practitioner.id, cleanFilters(filters))).filter((b) =>
    matchesKpi(safeKpi, b, now)
  );
  if (safeKpi === "upcoming") matching.reverse();

  const pages = Math.max(1, Math.ceil(matching.length / size));
  const current = Math.min(Math.max(Math.floor(page) || 1, 1), pages);
  const slice = matching.slice((current - 1) * size, current * size);
  const rows = await toDashboardRows(slice, await payoutsFor(practitioner.id, slice), now);

  return { rows, total: matching.length, page: current, pageSize: size };
}
