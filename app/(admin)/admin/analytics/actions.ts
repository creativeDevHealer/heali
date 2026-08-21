"use server";

import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { TAXONOMY_NAME_COLUMNS, localisedName } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";

export interface AnalyticsFilters {
  from: string;
  to: string;
  /** Empty means every treatment type. */
  domainId?: string;
  specialtyId?: string;
}

export interface FunnelStep {
  label: string;
  count: number;
  conversion: number | null;
}

export interface TrendPoint {
  month: string;
  gmv: number;
  bookings: number;
  newPractitioners: number;
  cancellationRate: number;
}

export interface TherapistRow {
  practitionerId: string;
  name: string;
  completed: number;
  cancellationRate: number;
  averageRating: number;
  revenue: number;
  lastActive: string | null;
}

/** One day on the visitors chart — T81. */
export interface VisitPoint {
  day: string;
  practitioners: number;
  patients: number;
  guests: number;
}

export interface CohortRow {
  cohort: string;
  size: number;
  /** Share of the cohort still booking, by months since registration. */
  retention: number[];
}

export interface AdminAnalytics {
  gmv: number;
  activeTherapists: number;
  activePatients: number;
  cancellationRate: number;
  therapistFunnel: FunnelStep[];
  patientFunnel: FunnelStep[];
  therapists: TherapistRow[];
  trends: TrendPoint[];
  cohorts: CohortRow[];
  dailyVisits: VisitPoint[];
  filterOptions: {
    domains: { id: string; name: string }[];
    specialties: { id: string; name: string; domainId: string }[];
  };
}

function percent(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 100);
}

function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

function withStep(counts: { label: string; count: number }[]): FunnelStep[] {
  return counts.map((step, i) => ({
    ...step,
    conversion: i === 0 ? null : percent(step.count, counts[i - 1].count),
  }));
}

const CANCELLED = new Set(["canceled", "cancelled", "declined"]);
const COMPLETED = new Set(["completed"]);

/**
 * Platform analytics — therapist note T81.
 *
 * Computed from the operational tables on each request. That keeps every number
 * consistent with what the rest of the admin panel shows, and avoids an events
 * pipeline nobody would maintain. T82 asks whether admin should be able to build
 * their own charts; this is Option C — a fixed set, which is what the note calls
 * the MVP.
 *
 * GMV is transaction volume, not Heali's margin: the sum of every booked
 * session in range, cancelled ones included, because they were transacted.
 */
export async function fetchAdminAnalytics(
  filters: AnalyticsFilters
): Promise<AdminAnalytics | null> {
  await requireAdmin();
  const admin = createAdminClient();
  // Funnel step names are rendered verbatim, so they follow the request locale.
  const t = await getTranslations("admin.analytics");
  // Treatment-type and speciality names are database rows, not message keys —
  // the filter labels come from the row's English name when there is one.
  const locale = (await getLocale()) as Locale;

  const [{ data: domains }, { data: specialties }] = await Promise.all([
    admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).eq("is_active", true).order("name"),
    admin
      .from("specialties")
      .select("id, name, name_en, domain_id")
      .eq("is_active", true)
      .order("name"),
  ]);

  const filterOptions = {
    domains: (domains ?? []).map((d) => ({ id: d.id as string, name: localisedName(d, locale) })),
    specialties: (specialties ?? []).map((s) => ({
      id: s.id as string,
      name: localisedName(s, locale),
      domainId: s.domain_id as string,
    })),
  };

  // The specialty filter narrows to practitioners offering it, since a booking
  // records a treatment type rather than a specialty.
  let specialtyPractitionerIds: string[] | null = null;
  if (filters.specialtyId) {
    const { data: blocks } = await admin
      .from("practitioner_treatment_types")
      .select("practitioner_id, specialty_ids")
      .contains("specialty_ids", [filters.specialtyId]);
    specialtyPractitionerIds = [
      ...new Set((blocks ?? []).map((b) => b.practitioner_id as string)),
    ];
  }

  let bookingQuery = admin
    .from("bookings")
    .select("id, practitioner_id, patient_id, domain_id, status, price_at_booking, scheduled_date, qr_scanned_at, created_at");
  if (filters.domainId) bookingQuery = bookingQuery.eq("domain_id", filters.domainId);
  if (specialtyPractitionerIds) {
    if (specialtyPractitionerIds.length === 0) {
      // No practitioner offers it — every metric is legitimately zero.
      return {
        gmv: 0,
        activeTherapists: 0,
        activePatients: 0,
        cancellationRate: 0,
        therapistFunnel: [],
        patientFunnel: [],
        therapists: [],
        trends: [],
        cohorts: [],
        dailyVisits: [],
        filterOptions,
      };
    }
    bookingQuery = bookingQuery.in("practitioner_id", specialtyPractitionerIds);
  }

  const [{ data: allBookings }, { data: profiles }, { data: patients }, { data: visits }] =
    await Promise.all([
      bookingQuery,
      admin
        .from("practitioner_profiles")
        .select("id, user_id, display_name, verification_status, is_publicly_visible, onboarding_step, average_rating, created_at"),
      admin.from("users").select("id, created_at").eq("role", "patient"),
      // T81 — site traffic is not attached to a treatment type, so this reads
      // the date range only. The domain and specialty filters have nothing to
      // narrow here and are deliberately not applied.
      admin
        .from("site_visits")
        .select("visited_on, audience")
        .gte("visited_on", filters.from)
        .lte("visited_on", filters.to),
    ]);

  const bookings = allBookings ?? [];
  const inRange = bookings.filter(
    (b) =>
      (b.scheduled_date as string) >= filters.from && (b.scheduled_date as string) <= filters.to
  );

  const gmv = Number(
    inRange.reduce((sum, b) => sum + (Number(b.price_at_booking) || 0), 0).toFixed(2)
  );
  const cancelled = inRange.filter((b) => CANCELLED.has(b.status as string)).length;

  const activeTherapists = new Set(
    inRange
      .filter((b) => COMPLETED.has(b.status as string) || b.qr_scanned_at)
      .map((b) => b.practitioner_id as string)
  ).size;
  const activePatients = new Set(inRange.map((b) => b.patient_id as string)).size;

  // ── Therapist funnel (T81) ───────────────────────────────────────────
  const allProfiles = profiles ?? [];
  const onboarded = allProfiles.filter((p) => (p.onboarding_step as number) >= 5);
  const live = allProfiles.filter(
    (p) => p.verification_status === "approved" && p.is_publicly_visible
  );
  const withBooking = new Set(bookings.map((b) => b.practitioner_id as string));
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const recentlyActive = new Set(
    bookings
      .filter((b) => new Date(b.scheduled_date as string) >= thirtyDaysAgo)
      .map((b) => b.practitioner_id as string)
  );

  const therapistFunnel = withStep([
    { label: t("funnelRegistered"), count: allProfiles.length },
    { label: t("funnelOnboarded"), count: onboarded.length },
    { label: t("funnelLiveProfile"), count: live.length },
    { label: t("funnelFirstBooking"), count: withBooking.size },
    { label: t("funnelActive30Days"), count: recentlyActive.size },
  ]);

  // ── Patient funnel (T81) ─────────────────────────────────────────────
  const bookingsByPatient = new Map<string, typeof bookings>();
  for (const b of bookings) {
    const key = b.patient_id as string;
    const list = bookingsByPatient.get(key) ?? [];
    list.push(b);
    bookingsByPatient.set(key, list);
  }
  const patientsWithCompleted = [...bookingsByPatient.values()].filter((list) =>
    list.some((b) => COMPLETED.has(b.status as string) || b.qr_scanned_at)
  ).length;
  const patientsWhoReturned = [...bookingsByPatient.values()].filter(
    (list) => list.length >= 2
  ).length;

  const patientFunnel = withStep([
    { label: t("funnelRegistered"), count: (patients ?? []).length },
    { label: t("funnelFirstBooking"), count: bookingsByPatient.size },
    { label: t("funnelFirstCompleted"), count: patientsWithCompleted },
    { label: t("funnelBookedAgain"), count: patientsWhoReturned },
  ]);

  // ── Therapist table (T81) ────────────────────────────────────────────
  const stats = new Map<
    string,
    { completed: number; cancelled: number; total: number; revenue: number; last: string | null }
  >();
  for (const b of inRange) {
    const key = b.practitioner_id as string;
    const entry =
      stats.get(key) ?? { completed: 0, cancelled: 0, total: 0, revenue: 0, last: null };
    entry.total++;
    const status = b.status as string;
    if (CANCELLED.has(status)) entry.cancelled++;
    if (COMPLETED.has(status) || b.qr_scanned_at) {
      entry.completed++;
      entry.revenue += Number(b.price_at_booking) || 0;
    }
    const date = b.scheduled_date as string;
    if (!entry.last || date > entry.last) entry.last = date;
    stats.set(key, entry);
  }

  const therapists: TherapistRow[] = allProfiles
    .filter((p) => stats.has(p.id as string))
    .map((p) => {
      const entry = stats.get(p.id as string)!;
      return {
        practitionerId: p.id as string,
        name: (p.display_name as string) ?? "—",
        completed: entry.completed,
        cancellationRate: percent(entry.cancelled, entry.total),
        averageRating: Number(p.average_rating) || 0,
        revenue: Number(entry.revenue.toFixed(2)),
        lastActive: entry.last,
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  // ── Monthly trends (T81) ─────────────────────────────────────────────
  const months = new Map<
    string,
    { gmv: number; bookings: number; cancelled: number; newPractitioners: number }
  >();
  const bucket = (key: string) => {
    const entry = months.get(key) ?? { gmv: 0, bookings: 0, cancelled: 0, newPractitioners: 0 };
    months.set(key, entry);
    return entry;
  };
  for (const b of inRange) {
    const entry = bucket(monthKey(b.scheduled_date as string));
    entry.gmv += Number(b.price_at_booking) || 0;
    entry.bookings++;
    if (CANCELLED.has(b.status as string)) entry.cancelled++;
  }
  for (const p of allProfiles) {
    const created = (p.created_at as string).slice(0, 10);
    if (created < filters.from || created > filters.to) continue;
    bucket(monthKey(created)).newPractitioners++;
  }

  const trends: TrendPoint[] = [...months.entries()]
    .map(([month, v]) => ({
      month,
      gmv: Number(v.gmv.toFixed(2)),
      bookings: v.bookings,
      newPractitioners: v.newPractitioners,
      cancellationRate: percent(v.cancelled, v.bookings),
    }))
    .sort((a, b) => a.month.localeCompare(b.month));

  // ── Cohort retention (T81) ───────────────────────────────────────────
  // Patients grouped by the month they registered, tracked forward by how many
  // booked in each subsequent month. Six months is enough to read the shape
  // without the table running off the screen.
  const HORIZON = 6;
  const cohortMembers = new Map<string, string[]>();
  for (const p of patients ?? []) {
    const key = monthKey(p.created_at as string);
    const list = cohortMembers.get(key) ?? [];
    list.push(p.id as string);
    cohortMembers.set(key, list);
  }

  const activeMonths = new Map<string, Set<string>>();
  for (const b of bookings) {
    const key = b.patient_id as string;
    const set = activeMonths.get(key) ?? new Set<string>();
    set.add(monthKey(b.scheduled_date as string));
    activeMonths.set(key, set);
  }

  const cohorts: CohortRow[] = [...cohortMembers.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 12)
    .map(([cohort, members]) => {
      const [year, month] = cohort.split("-").map(Number);
      const retention = Array.from({ length: HORIZON }, (_, offset) => {
        const d = new Date(year, month - 1 + offset, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const active = members.filter((id) => activeMonths.get(id)?.has(key)).length;
        return percent(active, members.length);
      });
      return { cohort, size: members.length, retention };
    });

  // ── Daily unique visitors (T81) ──────────────────────────────────────
  // One row per browser per day is already what the table stores, so counting
  // rows per day IS the unique-visitor figure. Days with no traffic are filled
  // in with zeros so the line does not silently skip them.
  const visitsByDay = new Map<string, { practitioners: number; patients: number; guests: number }>();
  for (const v of visits ?? []) {
    const day = String(v.visited_on).slice(0, 10);
    const entry = visitsByDay.get(day) ?? { practitioners: 0, patients: 0, guests: 0 };
    const audience = v.audience as string;
    if (audience === "practitioner") entry.practitioners++;
    else if (audience === "patient") entry.patients++;
    else entry.guests++;
    visitsByDay.set(day, entry);
  }

  const dailyVisits: VisitPoint[] = [];
  const cursor = new Date(`${filters.from}T00:00:00Z`);
  const lastDay = new Date(`${filters.to}T00:00:00Z`);
  // A year of points is already more than the chart can usefully draw; the cap
  // stops an absurd range from producing an unbounded payload.
  for (let guard = 0; cursor <= lastDay && guard < 366; guard++) {
    const day = cursor.toISOString().slice(0, 10);
    const entry = visitsByDay.get(day) ?? { practitioners: 0, patients: 0, guests: 0 };
    dailyVisits.push({ day, ...entry });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return {
    gmv,
    activeTherapists,
    activePatients,
    cancellationRate: percent(cancelled, inRange.length),
    therapistFunnel,
    patientFunnel,
    therapists,
    trends,
    cohorts,
    dailyVisits,
    filterOptions,
  };
}

export interface TherapistDetail {
  name: string;
  monthlyRevenue: { month: string; revenue: number; sessions: number }[];
  sessions: {
    id: string;
    date: string;
    patientName: string;
    status: string;
    verified: boolean;
    amount: number;
  }[];
  invoices: { period: string; sessions: number; amount: number; status: string }[];
}

/** T81 — the drill-down behind a row in the therapist table. */
export async function fetchTherapistDetail(
  practitionerId: string
): Promise<TherapistDetail | null> {
  await requireAdmin();
  const admin = createAdminClient();

  const [{ data: profile }, { data: bookings }, { data: invoices }] = await Promise.all([
    admin
      .from("practitioner_profiles")
      .select("display_name")
      .eq("id", practitionerId)
      .maybeSingle(),
    admin
      .from("bookings")
      .select("id, scheduled_date, status, price_at_booking, qr_scanned_at, users!bookings_patient_id_fkey ( full_name )")
      .eq("practitioner_id", practitionerId)
      .order("scheduled_date", { ascending: false })
      .limit(200),
    admin
      .from("practitioner_invoices")
      .select("period_start, sessions, amount, status")
      .eq("practitioner_id", practitionerId)
      .order("period_start", { ascending: false }),
  ]);

  if (!profile) return null;

  const monthly = new Map<string, { revenue: number; sessions: number }>();
  for (const b of bookings ?? []) {
    if (!(COMPLETED.has(b.status as string) || b.qr_scanned_at)) continue;
    const key = monthKey(b.scheduled_date as string);
    const entry = monthly.get(key) ?? { revenue: 0, sessions: 0 };
    entry.revenue += Number(b.price_at_booking) || 0;
    entry.sessions++;
    monthly.set(key, entry);
  }

  return {
    name: (profile.display_name as string) ?? "—",
    monthlyRevenue: [...monthly.entries()]
      .map(([month, v]) => ({
        month,
        revenue: Number(v.revenue.toFixed(2)),
        sessions: v.sessions,
      }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    sessions: (bookings ?? []).map((b: Record<string, unknown>) => {
      const patient = b.users as unknown as { full_name: string | null } | null;
      return {
        id: b.id as string,
        date: b.scheduled_date as string,
        patientName: patient?.full_name ?? "—",
        status: b.status as string,
        verified: Boolean(b.qr_scanned_at),
        amount: Number(b.price_at_booking) || 0,
      };
    }),
    invoices: (invoices ?? []).map((i: Record<string, unknown>) => ({
      period: (i.period_start as string).slice(0, 7),
      sessions: Number(i.sessions) || 0,
      amount: Number(i.amount) || 0,
      status: i.status as string,
    })),
  };
}
