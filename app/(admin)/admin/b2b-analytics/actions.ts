"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
import { isMissingTableError } from "@/lib/supabase/schema-errors";

async function requireAdmin(): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;

  const admin = createAdminClient();
  const { data } = await admin.from("users").select("role").eq("id", user.id).maybeSingle();
  return data?.role === "admin";
}

export interface FunnelStep {
  label: string;
  count: number;
  /** Share of the step above it, 0–100. Null for the first step. */
  conversion: number | null;
}

export interface DistributionRow {
  key: string;
  count: number;
  percent: number;
}

/** One step of the client's B2B measurement list, counted from the database. */
export interface ConversionCount {
  key: "orgRegistered" | "paymentCompleted" | "benefitCreated" | "benefitAssigned" | "meetingRequested";
  total: number;
  last30: number;
}

export interface MeetingRequestRow {
  id: string;
  fullName: string;
  companyName: string;
  email: string;
  phone: string;
  teamSize: string;
  message: string | null;
  createdAt: string;
}

export interface B2bAnalytics {
  /**
   * Client notes 2026-10-19 — sign-up, payment, benefit created, assigned to
   * employees, sales meeting requested. The same five go to GA as b2b_* events.
   */
  conversions: ConversionCount[];
  /** The latest "book an intro meeting" requests, newest first. */
  meetingRequests: MeetingRequestRow[];
  /** #100 — registration onward. Pre-registration steps need web analytics. */
  funnel: FunnelStep[];
  /** #101 — median days from registration to first gift. */
  medianDaysToFirstGift: number | null;
  /** #102 */
  percentOrgsThatSent: number;
  /** #103 */
  percentOrgsWithRoster: number;
  /** #104 */
  sendsPerOrgPerMonth: number;
  /** #105 */
  activeOrgs: { d30: number; d60: number; d90: number };
  /** #108 */
  percentScheduled: number;
  /** #109 */
  byPackage: DistributionRow[];
  /** #110 */
  byAmount: DistributionRow[];
  /** #111 */
  avgEmployeesPerSend: number;
  /** #112 */
  percentOrgsWithActiveRetainer: number;
  /** #113 */
  retainerMrr: number;
  /** #114 */
  retainerChurnPercent: number;
  /** #115 */
  redemptionRate: number;
  /** #116 — median days from claim to first booking. */
  medianDaysToFirstBooking: number | null;
  /** #117 */
  newVsExisting: { newUsers: number; existingUsers: number };
  /** #118 */
  topOrgs: { orgName: string; total: number }[];
  totalOrgs: number;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1))
    : sorted[mid];
}

function daysBetween(from: string, to: string): number {
  return Math.max(
    0,
    Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000)
  );
}

function percent(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 100);
}

function distribution(counts: Map<string, number>, total: number): DistributionRow[] {
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count, percent: percent(count, total) }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Heali-internal B2B metrics — notes #100–#118.
 *
 * Everything is derived from the operational tables at read time rather than
 * from an events pipeline. That keeps the numbers honest with no ingestion to
 * maintain, at the cost of the pre-registration funnel steps (#100.1–#100.3),
 * which are page views and belong to web analytics; the funnel here starts at
 * the first step the database can see.
 */
export async function fetchB2bAnalytics(): Promise<B2bAnalytics | null> {
  if (!(await requireAdmin())) return null;

  const admin = createAdminClient();
  const [
    { data: orgs },
    { data: employees },
    { data: sends },
    { data: plans },
    { data: recipients },
    { data: charges },
    meetings,
  ] = await Promise.all([
    admin.from("organizations").select("id, legal_name, trade_name, created_at"),
    admin.from("org_employees").select("org_id"),
    admin
      .from("org_gift_sends")
      .select("id, org_id, package_label, amount_per_employee, recipient_count, total_amount, send_on, sent_at, created_at, payment_status, paid_at"),
    admin
      .from("org_retainer_plans")
      .select("id, org_id, amount_per_employee, start_date, end_date, cancelled_at, created_at, org_retainer_members ( added_at, removed_at )"),
    admin
      .from("org_gift_recipients")
      .select("id, claimed_by, claimed_at, created_at, org_gift_sends!inner ( sent_at )"),
    admin.from("org_retainer_charges").select("charged_at").eq("status", "charged"),
    admin
      .from("business_meeting_requests")
      .select("id, full_name, company_name, email, phone, team_size, message, created_at")
      .order("created_at", { ascending: false }),
  ]);

  // Before db/migrations/2026-10-business-meetings.sql runs there is no table;
  // that reads as "no requests yet", not as a broken screen.
  if (meetings.error && !isMissingTableError(meetings.error)) {
    console.error("[fetchB2bAnalytics] meeting requests failed:", meetings.error);
  }
  const meetingRows = meetings.error ? [] : (meetings.data ?? []);

  const allOrgs = orgs ?? [];
  const totalOrgs = allOrgs.length;
  const today = new Date().toISOString().slice(0, 10);

  const orgsWithRoster = new Set((employees ?? []).map((e) => e.org_id as string));

  // Sends, grouped per org and ordered, so "first gift" and "second gift" are
  // both answerable from one pass.
  const sendsByOrg = new Map<string, { sentAt: string; total: number }[]>();
  for (const s of sends ?? []) {
    if (!s.sent_at) continue;
    const key = s.org_id as string;
    const list = sendsByOrg.get(key) ?? [];
    list.push({ sentAt: s.sent_at as string, total: Number(s.total_amount) || 0 });
    sendsByOrg.set(key, list);
  }
  for (const list of sendsByOrg.values()) list.sort((a, b) => a.sentAt.localeCompare(b.sentAt));

  const orgsWithSecondSend = [...sendsByOrg.values()].filter((l) => l.length >= 2).length;

  const livePlansByOrg = new Map<string, { amount: number; members: number }[]>();
  let cancelledOrExpired = 0;
  for (const p of plans ?? []) {
    const members = ((p.org_retainer_members as { removed_at: string | null }[]) ?? []).filter(
      (m) => !m.removed_at
    ).length;
    const isLive = !p.cancelled_at && (p.end_date as string) > today;
    if (!isLive) {
      cancelledOrExpired++;
      continue;
    }
    const key = p.org_id as string;
    const list = livePlansByOrg.get(key) ?? [];
    list.push({ amount: Number(p.amount_per_employee) || 0, members });
    livePlansByOrg.set(key, list);
  }

  // #100 — the part of the funnel the database can answer.
  const tFunnel = await getTranslations("admin.b2bAnalytics.funnel");
  const funnelCounts = [
    { label: tFunnel("registered"), count: totalOrgs },
    { label: tFunnel("uploadedRoster"), count: orgsWithRoster.size },
    { label: tFunnel("sentFirstGift"), count: sendsByOrg.size },
    { label: tFunnel("sentSecondGift"), count: orgsWithSecondSend },
    { label: tFunnel("startedRetainer"), count: livePlansByOrg.size },
  ];
  const funnel: FunnelStep[] = funnelCounts.map((step, i) => ({
    ...step,
    conversion: i === 0 ? null : percent(step.count, funnelCounts[i - 1].count),
  }));

  // #101 — median, not mean: one org that took a year would distort an average.
  const daysToFirstGift: number[] = [];
  for (const org of allOrgs) {
    const list = sendsByOrg.get(org.id as string);
    if (!list || list.length === 0) continue;
    daysToFirstGift.push(daysBetween(org.created_at as string, list[0].sentAt));
  }

  // #105 — an org counts as active if it sent within the window.
  const activeWithin = (days: number) => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const iso = cutoff.toISOString();
    let count = 0;
    for (const list of sendsByOrg.values()) {
      if (list.some((s) => s.sentAt >= iso)) count++;
    }
    return count;
  };

  // #104 — sends per active org per month over each org's own lifetime, so a
  // young account isn't penalised for existing for two weeks.
  let ratePerOrg = 0;
  for (const org of allOrgs) {
    const list = sendsByOrg.get(org.id as string);
    if (!list || list.length === 0) continue;
    const months = Math.max(1, daysBetween(org.created_at as string, today) / 30);
    ratePerOrg += list.length / months;
  }
  const sendsPerOrgPerMonth =
    sendsByOrg.size === 0 ? 0 : Number((ratePerOrg / sendsByOrg.size).toFixed(2));

  const sentSends = (sends ?? []).filter((s) => s.sent_at);
  const scheduled = (sends ?? []).filter((s) => s.send_on).length;

  const packageCounts = new Map<string, number>();
  const amountCounts = new Map<string, number>();
  let recipientTotal = 0;
  for (const s of sentSends) {
    const label = s.package_label as string;
    packageCounts.set(label, (packageCounts.get(label) ?? 0) + 1);
    const amount = `₪${Number(s.amount_per_employee)}`;
    amountCounts.set(amount, (amountCounts.get(amount) ?? 0) + 1);
    recipientTotal += Number(s.recipient_count) || 0;
  }

  // #113 — MRR is what live plans will bill next cycle, not what was billed.
  let mrr = 0;
  for (const list of livePlansByOrg.values()) {
    for (const p of list) mrr += p.amount * p.members;
  }

  // #115–#117 — the employee side, keyed on gift recipients who claimed.
  const deliveredRecipients = (recipients ?? []).filter((r) => {
    const send = r.org_gift_sends as unknown as { sent_at: string | null };
    return Boolean(send?.sent_at);
  });
  const claimerIds = [
    ...new Set(
      deliveredRecipients.map((r) => r.claimed_by as string | null).filter(Boolean) as string[]
    ),
  ];

  let redeemed = 0;
  const daysToFirstBooking: number[] = [];
  let newUsers = 0;
  let existingUsers = 0;

  if (claimerIds.length > 0) {
    const [{ data: bookings }, { data: users }] = await Promise.all([
      admin
        .from("bookings")
        .select("patient_id, created_at")
        .in("patient_id", claimerIds)
        .order("created_at", { ascending: true }),
      admin.from("users").select("id, created_at").in("id", claimerIds),
    ]);

    const firstBooking = new Map<string, string>();
    for (const b of bookings ?? []) {
      const patientId = b.patient_id as string;
      if (!firstBooking.has(patientId)) firstBooking.set(patientId, b.created_at as string);
    }

    const userCreatedAt = new Map(
      (users ?? []).map((u) => [u.id as string, u.created_at as string])
    );

    for (const r of deliveredRecipients) {
      const userId = r.claimed_by as string | null;
      if (!userId) continue;
      const booked = firstBooking.get(userId);
      if (booked) {
        redeemed++;
        const claimedAt = r.claimed_at as string | null;
        if (claimedAt && booked >= claimedAt) {
          daysToFirstBooking.push(daysBetween(claimedAt, booked));
        }
      }
      // #117 — an account created after the gift landed is growth the B2B
      // product brought in; one created before was already a Heali patient.
      const accountCreated = userCreatedAt.get(userId);
      const giftCreated = r.created_at as string;
      if (accountCreated && accountCreated >= giftCreated) newUsers++;
      else existingUsers++;
    }
  }

  // #118 — lifetime spend per org, top accounts first.
  const spendByOrg = new Map<string, number>();
  for (const [orgId, list] of sendsByOrg) {
    spendByOrg.set(orgId, list.reduce((sum, s) => sum + s.total, 0));
  }
  const orgNames = new Map(
    allOrgs.map((o) => [
      o.id as string,
      ((o.trade_name as string) || (o.legal_name as string)) ?? "",
    ])
  );
  const topOrgs = [...spendByOrg.entries()]
    .map(([orgId, total]) => ({
      orgName: orgNames.get(orgId) ?? "",
      total: Number(total.toFixed(2)),
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  const totalPlans = (plans ?? []).length;

  // Client notes 2026-10-19 — each measured step, all-time and last 30 days.
  // A gift send is one benefit; a monthly plan is another. Assignments count
  // people: every gift recipient and every employee enrolled in a plan.
  const cutoff30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const tally = (dates: (string | null | undefined)[], weights?: number[]) => {
    let total = 0;
    let last30 = 0;
    dates.forEach((date, i) => {
      if (!date) return;
      const weight = weights ? weights[i] : 1;
      total += weight;
      if (date >= cutoff30) last30 += weight;
    });
    return { total, last30 };
  };
  const paidGifts = (sends ?? []).filter((s) => s.payment_status === "paid");
  const planMembers = (plans ?? []).flatMap(
    (p) => (p.org_retainer_members as { added_at: string | null }[] | null) ?? []
  );
  const conversions: ConversionCount[] = [
    { key: "orgRegistered", ...tally(allOrgs.map((o) => o.created_at as string)) },
    {
      key: "paymentCompleted",
      ...tally([
        ...paidGifts.map((s) => (s.paid_at as string | null) ?? (s.created_at as string)),
        ...(charges ?? []).map((c) => c.charged_at as string | null),
      ]),
    },
    {
      key: "benefitCreated",
      ...tally([
        ...(sends ?? []).map((s) => s.created_at as string),
        ...(plans ?? []).map((p) => p.created_at as string),
      ]),
    },
    {
      key: "benefitAssigned",
      ...tally(
        [...(sends ?? []).map((s) => s.created_at as string), ...planMembers.map((m) => m.added_at)],
        [...(sends ?? []).map((s) => Number(s.recipient_count) || 0), ...planMembers.map(() => 1)]
      ),
    },
    { key: "meetingRequested", ...tally(meetingRows.map((m) => m.created_at as string)) },
  ];

  return {
    conversions,
    meetingRequests: meetingRows.slice(0, 20).map((m) => ({
      id: m.id as string,
      fullName: m.full_name as string,
      companyName: m.company_name as string,
      email: m.email as string,
      phone: m.phone as string,
      teamSize: m.team_size as string,
      message: (m.message as string | null) ?? null,
      createdAt: m.created_at as string,
    })),
    funnel,
    medianDaysToFirstGift: median(daysToFirstGift),
    percentOrgsThatSent: percent(sendsByOrg.size, totalOrgs),
    percentOrgsWithRoster: percent(orgsWithRoster.size, totalOrgs),
    sendsPerOrgPerMonth,
    activeOrgs: { d30: activeWithin(30), d60: activeWithin(60), d90: activeWithin(90) },
    percentScheduled: percent(scheduled, (sends ?? []).length),
    byPackage: distribution(packageCounts, sentSends.length),
    byAmount: distribution(amountCounts, sentSends.length),
    avgEmployeesPerSend:
      sentSends.length === 0 ? 0 : Number((recipientTotal / sentSends.length).toFixed(1)),
    percentOrgsWithActiveRetainer: percent(livePlansByOrg.size, totalOrgs),
    retainerMrr: Number(mrr.toFixed(2)),
    retainerChurnPercent: percent(cancelledOrExpired, totalPlans),
    redemptionRate: percent(redeemed, deliveredRecipients.length),
    medianDaysToFirstBooking: median(daysToFirstBooking),
    newVsExisting: { newUsers, existingUsers },
    topOrgs,
    totalOrgs,
  };
}
