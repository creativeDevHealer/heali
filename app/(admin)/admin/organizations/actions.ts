"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { adminMessageEmail } from "@/lib/email/admin-templates";
import { getTranslations } from "next-intl/server";

interface ActionResult {
  success: boolean;
  error?: string;
}

/** Every action here is Heali-internal; nothing is reachable by an org user. */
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

export interface AdminOrgRow {
  id: string;
  legalName: string;
  companyId: string;
  tradeName: string | null;
  industry: string | null;
  employeeCount: number | null;
  contactEmail: string;
  suspended: boolean;
  createdAt: string;
  employees: number;
  giftsSent: number;
  totalSpent: number;
  activePlans: number;
  /**
   * The people behind the account — the owner first, then team members who
   * joined (admin requirements 2026-09: "contact person name(s)").
   */
  contacts: { name: string; email: string; isOwner: boolean }[];
  /** Which track the org is on — its active monthly plans, by name. */
  activePlanNames: string[];
  /** The package of its most recent gift send, for orgs without a plan. */
  lastGiftLabel: string | null;
}

/** #97 — every org account, with the numbers that decide who to look at first. */
export async function fetchOrganizations(): Promise<AdminOrgRow[]> {
  if (!(await requireAdmin())) return [];

  const admin = createAdminClient();
  const [{ data: orgs }, { data: employees }, { data: sends }, { data: plans }, { data: members }] =
    await Promise.all([
      admin
        .from("organizations")
        .select("id, legal_name, company_id, trade_name, industry, employee_count, contact_email, suspended_at, created_at")
        .order("created_at", { ascending: false }),
      admin.from("org_employees").select("org_id"),
      admin
        .from("org_gift_sends")
        .select("org_id, recipient_count, total_amount, sent_at, package_label")
        .not("sent_at", "is", null)
        .order("sent_at", { ascending: false }),
      admin.from("org_retainer_plans").select("org_id, name, cancelled_at, end_date"),
      admin
        .from("org_members")
        .select("org_id, email, is_owner, joined_at, users ( full_name )")
        .not("joined_at", "is", null),
    ]);

  const contactsByOrg = new Map<string, AdminOrgRow["contacts"]>();
  for (const m of members ?? []) {
    const key = m.org_id as string;
    const list = contactsByOrg.get(key) ?? [];
    const user = m.users as unknown as { full_name: string | null } | null;
    list.push({
      name: user?.full_name ?? "",
      email: m.email as string,
      isOwner: Boolean(m.is_owner),
    });
    contactsByOrg.set(key, list);
  }
  for (const list of contactsByOrg.values()) {
    list.sort((a, b) => Number(b.isOwner) - Number(a.isOwner));
  }

  const lastGiftByOrg = new Map<string, string>();
  for (const s of sends ?? []) {
    const key = s.org_id as string;
    // Newest first, so the first one seen is the latest.
    if (!lastGiftByOrg.has(key) && s.package_label) lastGiftByOrg.set(key, s.package_label as string);
  }

  const employeeCounts = new Map<string, number>();
  for (const e of employees ?? []) {
    const key = e.org_id as string;
    employeeCounts.set(key, (employeeCounts.get(key) ?? 0) + 1);
  }

  const sendStats = new Map<string, { recipients: number; spent: number }>();
  for (const s of sends ?? []) {
    const key = s.org_id as string;
    const entry = sendStats.get(key) ?? { recipients: 0, spent: 0 };
    entry.recipients += Number(s.recipient_count) || 0;
    entry.spent += Number(s.total_amount) || 0;
    sendStats.set(key, entry);
  }

  const today = new Date().toISOString().slice(0, 10);
  const planCounts = new Map<string, number>();
  const planNames = new Map<string, string[]>();
  for (const p of plans ?? []) {
    if (p.cancelled_at || (p.end_date as string) <= today) continue;
    const key = p.org_id as string;
    planCounts.set(key, (planCounts.get(key) ?? 0) + 1);
    planNames.set(key, [...(planNames.get(key) ?? []), p.name as string]);
  }

  return (orgs ?? []).map((o: Record<string, unknown>) => {
    const id = o.id as string;
    const stats = sendStats.get(id);
    return {
      id,
      legalName: o.legal_name as string,
      companyId: o.company_id as string,
      tradeName: (o.trade_name as string) ?? null,
      industry: (o.industry as string) ?? null,
      employeeCount: (o.employee_count as number) ?? null,
      contactEmail: o.contact_email as string,
      suspended: Boolean(o.suspended_at),
      createdAt: o.created_at as string,
      employees: employeeCounts.get(id) ?? 0,
      giftsSent: stats?.recipients ?? 0,
      totalSpent: Number((stats?.spent ?? 0).toFixed(2)),
      activePlans: planCounts.get(id) ?? 0,
      contacts: contactsByOrg.get(id) ?? [],
      activePlanNames: planNames.get(id) ?? [],
      lastGiftLabel: lastGiftByOrg.get(id) ?? null,
    };
  });
}

/**
 * Email organizations from the admin panel (admin requirements, 2026-09).
 *
 * Each org is written to at its contact address and at every team member who
 * joined, deduplicated, so one message reaches the people who actually run the
 * account. Returns how many addresses it went to.
 */
export async function sendOrganizationEmail(
  orgIds: string[],
  subject: string,
  body: string
): Promise<ActionResult & { sent?: number }> {
  const t = await getTranslations("admin.organizations.errors");
  const tPanel = await getTranslations("adminPanel.orgs");
  if (!(await requireAdmin())) return { success: false, error: t("noPermission") };
  if (orgIds.length === 0) return { success: false, error: tPanel("noneSelected") };
  if (!subject.trim() || !body.trim()) return { success: false, error: tPanel("subjectBodyRequired") };

  const orgs = (await fetchOrganizations()).filter((o) => orgIds.includes(o.id));
  const recipients = new Set<string>();
  for (const org of orgs) {
    for (const address of [org.contactEmail, ...org.contacts.map((c) => c.email)]) {
      const clean = address?.trim().toLowerCase();
      if (clean && clean.includes("@")) recipients.add(clean);
    }
  }
  if (recipients.size === 0) return { success: false, error: tPanel("noRecipients") };

  const template = adminMessageEmail({ subject, body });
  const results = await Promise.all(
    [...recipients].map((to) => sendEmail({ to, ...template }))
  );
  const sent = results.filter((r) => r.success).length;
  if (sent === 0) return { success: false, error: tPanel("sendFailed") };
  return { success: true, sent };
}

export interface AdminOrgDetail {
  org: AdminOrgRow;
  employees: { id: string; fullName: string; email: string; department: string | null }[];
  sends: {
    id: string;
    label: string;
    recipients: number;
    perEmployee: number;
    total: number;
    sentAt: string | null;
    scheduledFor: string | null;
    claimed: number;
  }[];
  plans: {
    id: string;
    name: string;
    amountPerEmployee: number;
    members: number;
    startDate: string;
    endDate: string;
    cancelled: boolean;
  }[];
}

/** #97 — the roster, send history and retainer configuration for one org. */
export async function fetchOrganizationDetail(orgId: string): Promise<AdminOrgDetail | null> {
  if (!(await requireAdmin())) return null;

  const orgs = await fetchOrganizations();
  const org = orgs.find((o) => o.id === orgId);
  if (!org) return null;

  const admin = createAdminClient();
  const [{ data: employees }, { data: sends }, { data: plans }] = await Promise.all([
    admin
      .from("org_employees")
      .select("id, full_name, email, department")
      .eq("org_id", orgId)
      .order("full_name"),
    admin
      .from("org_gift_sends")
      .select("id, package_label, recipient_count, amount_per_employee, total_amount, sent_at, send_on, org_gift_recipients ( claimed_at )")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false }),
    admin
      .from("org_retainer_plans")
      .select("id, name, amount_per_employee, start_date, end_date, cancelled_at, org_retainer_members ( removed_at )")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false }),
  ]);

  return {
    org,
    employees: (employees ?? []).map((e: Record<string, unknown>) => ({
      id: e.id as string,
      fullName: e.full_name as string,
      email: e.email as string,
      department: (e.department as string) ?? null,
    })),
    sends: (sends ?? []).map((s: Record<string, unknown>) => {
      const recipients = (s.org_gift_recipients as { claimed_at: string | null }[]) ?? [];
      return {
        id: s.id as string,
        label: s.package_label as string,
        recipients: Number(s.recipient_count) || 0,
        perEmployee: Number(s.amount_per_employee) || 0,
        total: Number(s.total_amount) || 0,
        sentAt: (s.sent_at as string) ?? null,
        scheduledFor: (s.send_on as string) ?? null,
        claimed: recipients.filter((r) => r.claimed_at).length,
      };
    }),
    plans: (plans ?? []).map((p: Record<string, unknown>) => {
      const members = (p.org_retainer_members as { removed_at: string | null }[]) ?? [];
      return {
        id: p.id as string,
        name: p.name as string,
        amountPerEmployee: Number(p.amount_per_employee) || 0,
        members: members.filter((m) => !m.removed_at).length,
        startDate: p.start_date as string,
        endDate: p.end_date as string,
        cancelled: Boolean(p.cancelled_at),
      };
    }),
  };
}

/** #97 — correct company details without a developer or a deploy. */
export async function updateOrganization(
  orgId: string,
  changes: {
    legalName: string;
    companyId: string;
    tradeName: string;
    industry: string;
    employeeCount: number | null;
    contactEmail: string;
  }
): Promise<ActionResult> {
  const t = await getTranslations("admin.organizations.errors");
  if (!(await requireAdmin())) return { success: false, error: t("noPermission") };

  if (changes.legalName.trim().length < 2) {
    return { success: false, error: t("legalNameRequired") };
  }
  if (!/^\d{8,9}$/.test(changes.companyId.trim())) {
    return { success: false, error: t("companyIdInvalid") };
  }
  if (!changes.contactEmail.includes("@")) {
    return { success: false, error: t("emailInvalid") };
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("organizations")
    .update({
      legal_name: changes.legalName.trim(),
      company_id: changes.companyId.trim(),
      trade_name: changes.tradeName.trim() || null,
      industry: changes.industry.trim() || null,
      employee_count: changes.employeeCount,
      contact_email: changes.contactEmail.trim(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", orgId);

  if (error) return { success: false, error: t("updateFailed") };
  return { success: true };
}

/**
 * #97 — suspend or reactivate an account.
 *
 * Suspension is a timestamp, not a delete: the roster, send history and
 * accumulated employee credit all survive, so reactivating restores the account
 * exactly as it was.
 */
export async function setOrganizationSuspended(
  orgId: string,
  suspended: boolean
): Promise<ActionResult> {
  const t = await getTranslations("admin.organizations.errors");
  if (!(await requireAdmin())) return { success: false, error: t("noPermission") };

  const admin = createAdminClient();
  const { error } = await admin
    .from("organizations")
    .update({ suspended_at: suspended ? new Date().toISOString() : null })
    .eq("id", orgId);

  if (error) return { success: false, error: t("suspendFailed") };
  return { success: true };
}

export interface AdminTransactionRow {
  id: string;
  kind: "gift" | "retainer";
  orgId: string;
  orgName: string;
  date: string;
  label: string;
  employees: number;
  total: number;
  status: string;
  failureReason: string | null;
}

/** #98 — every B2B transaction across all orgs, newest first. */
export async function fetchAllTransactions(): Promise<AdminTransactionRow[]> {
  if (!(await requireAdmin())) return [];

  const admin = createAdminClient();
  const [{ data: sends }, { data: charges }] = await Promise.all([
    admin
      .from("org_gift_sends")
      .select("id, org_id, package_label, recipient_count, total_amount, sent_at, payment_status, organizations!inner ( legal_name, trade_name )")
      .not("sent_at", "is", null),
    admin
      .from("org_retainer_charges")
      .select("id, billing_month, member_count, amount, status, failure_reason, charged_at, created_at, org_retainer_plans!inner ( name, org_id, organizations!inner ( legal_name, trade_name ) )"),
  ]);

  const giftRows: AdminTransactionRow[] = (sends ?? []).map((s: Record<string, unknown>) => {
    const org = s.organizations as unknown as { legal_name: string; trade_name: string | null };
    return {
      id: s.id as string,
      kind: "gift",
      orgId: s.org_id as string,
      orgName: org.trade_name || org.legal_name,
      date: s.sent_at as string,
      label: s.package_label as string,
      employees: Number(s.recipient_count) || 0,
      total: Number(s.total_amount) || 0,
      status: (s.payment_status as string) ?? "pending",
      failureReason: null,
    };
  });

  const chargeRows: AdminTransactionRow[] = (charges ?? []).map((c: Record<string, unknown>) => {
    const plan = c.org_retainer_plans as unknown as {
      name: string;
      org_id: string;
      organizations: { legal_name: string; trade_name: string | null };
    };
    return {
      id: c.id as string,
      kind: "retainer",
      orgId: plan.org_id,
      orgName: plan.organizations.trade_name || plan.organizations.legal_name,
      date: (c.charged_at as string) ?? (c.created_at as string),
      label: plan.name,
      employees: Number(c.member_count) || 0,
      total: Number(c.amount) || 0,
      status: (c.status as string) ?? "pending",
      failureReason: (c.failure_reason as string) ?? null,
    };
  });

  return [...giftRows, ...chargeRows].sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * #98 — mark a failed charge for another attempt.
 *
 * Resetting to pending is what makes the monthly job pick it up again; the
 * charge row itself is kept so the failure stays in the record.
 */
export async function retryRetainerCharge(chargeId: string): Promise<ActionResult> {
  const t = await getTranslations("admin.organizations.errors");
  if (!(await requireAdmin())) return { success: false, error: t("noPermission") };

  const admin = createAdminClient();
  const { error } = await admin
    .from("org_retainer_charges")
    .update({ status: "pending", failure_reason: null })
    .eq("id", chargeId)
    .eq("status", "failed");

  if (error) return { success: false, error: t("chargeUpdateFailed") };
  return { success: true };
}
