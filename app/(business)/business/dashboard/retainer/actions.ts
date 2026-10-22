"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { orgRetainerEnrollmentEmail } from "@/lib/email/templates";
import { employeeRetainerStoppedEmail } from "@/lib/email/b2b-templates";
import { localesForEmails } from "@/lib/email/locale";
import { fetchB2bSettings } from "@/lib/settings/b2b";
import { getTranslations } from "next-intl/server";
import { fetchMyOrg } from "../../actions";
import { isCardcomEnabled } from "@/lib/payments/cardcom";
import { syncOrgEventToCrm } from "@/lib/crm/gohighlevel";
import { isWholeCredits, minimumCreditAmount } from "@/lib/business/credits";
import { startOrgCardCapture } from "@/lib/payments/org-payments";

function formatDate(iso: string) {
  const [y, m, d] = iso.split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

/**
 * #48 — enrollment notice, sent once when someone joins a plan and never on the
 * monthly loads that follow.
 */
async function notifyEnrolled(
  admin: ReturnType<typeof createAdminClient>,
  employeeIds: string[],
  plan: { orgName: string; amount: number; startDate: string; endDate: string }
) {
  const { data: employees } = await admin
    .from("org_employees")
    .select("full_name, email")
    .in("id", employeeIds);

  // A whole plan's roster is mailed at once, so one lookup covers everyone
  // rather than a query per employee.
  const employeeLocales = await localesForEmails(
    (employees ?? []).map((e: Record<string, unknown>) => e.email as string)
  );

  await Promise.all(
    (employees ?? []).map((e: Record<string, unknown>) => {
      const employeeEmail = e.email as string;
      const template = orgRetainerEnrollmentEmail({
        fullName: e.full_name as string,
        orgName: plan.orgName,
        amount: plan.amount,
        startDate: formatDate(plan.startDate),
        endDate: formatDate(plan.endDate),
        locale: employeeLocales.get(employeeEmail.trim().toLowerCase()) ?? "he",
      });
      return sendEmail({
        to: employeeEmail,
        subject: template.subject,
        html: template.html,
      });
    })
  );
}

interface ActionResult {
  success: boolean;
  error?: string;
}

export type RetainerStatus = "active" | "scheduled" | "cancelled";

export interface RetainerMemberRow {
  id: string;
  employeeId: string;
  fullName: string;
  email: string;
  department: string | null;
}

export interface RetainerPlanRow {
  id: string;
  name: string;
  amountPerEmployee: number;
  startDate: string;
  endDate: string;
  status: RetainerStatus;
  memberCount: number;
  monthlyCost: number;
  members: RetainerMemberRow[];
}

export interface RetainerSummary {
  plans: RetainerPlanRow[];
  /** #37 — across active and scheduled plans only; cancelled are excluded. */
  enrolledEmployees: number;
  totalMonthlyCost: number;
}

/**
 * #39 — status is derived, never stored: comparing the start date to today
 * means a scheduled plan becomes active on its own without a job running.
 */
function deriveStatus(plan: { start_date: string; cancelled_at: string | null }): RetainerStatus {
  if (plan.cancelled_at) return "cancelled";
  const start = new Date(plan.start_date);
  start.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return start <= today ? "active" : "scheduled";
}

export async function fetchRetainerPlans(): Promise<RetainerSummary> {
  const empty = { plans: [], enrolledEmployees: 0, totalMonthlyCost: 0 };
  const org = await fetchMyOrg();
  if (!org) return empty;

  const admin = createAdminClient();
  const { data } = await admin
    .from("org_retainer_plans")
    .select(`
      id, name, amount_per_employee, start_date, end_date, cancelled_at,
      org_retainer_members (
        id, employee_id, removed_at,
        org_employees ( full_name, email, department )
      )
    `)
    .eq("org_id", org.id)
    .order("created_at", { ascending: false });

  const plans: RetainerPlanRow[] = (data ?? []).map((p: Record<string, unknown>) => {
    const rawMembers = (p.org_retainer_members as Record<string, unknown>[]) ?? [];
    // A removed member keeps their row for billing history (#44) but is not
    // part of the current headcount or cost.
    const members = rawMembers
      .filter((m) => !m.removed_at)
      .map((m) => {
        const employee = m.org_employees as unknown as {
          full_name: string;
          email: string;
          department: string | null;
        } | null;
        return {
          id: m.id as string,
          employeeId: m.employee_id as string,
          fullName: employee?.full_name ?? "",
          email: employee?.email ?? "",
          department: employee?.department ?? null,
        };
      });

    const amount = Number(p.amount_per_employee) || 0;
    return {
      id: p.id as string,
      name: p.name as string,
      amountPerEmployee: amount,
      startDate: p.start_date as string,
      endDate: p.end_date as string,
      status: deriveStatus({
        start_date: p.start_date as string,
        cancelled_at: (p.cancelled_at as string) ?? null,
      }),
      memberCount: members.length,
      monthlyCost: Number((amount * members.length).toFixed(2)),
      members,
    };
  });

  const live = plans.filter((p) => p.status !== "cancelled");
  return {
    plans,
    enrolledEmployees: live.reduce((sum, p) => sum + p.memberCount, 0),
    totalMonthlyCost: Number(live.reduce((sum, p) => sum + p.monthlyCost, 0).toFixed(2)),
  };
}

export interface CreateRetainerInput {
  name: string;
  employeeIds: string[];
  amountPerEmployee: number;
  startDate: string;
  endDate: string;
}

/**
 * Create a retainer plan — B2B notes #40–#43.
 *
 * The ₪150 floor, the 1st-of-month start and end-after-start are all enforced
 * as database constraints too; these checks exist to return a readable message
 * rather than a constraint violation.
 */
export async function createRetainerPlan(input: CreateRetainerInput): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };

  if (input.employeeIds.length === 0) {
    return { success: false, error: t("selectAtLeastOneEmployee") };
  }
  // #38 — the name is free text; unnamed plans are labelled by headcount so the
  // table never shows a blank row.
  const name =
    input.name.trim() || t("retainerDefaultPlanName", { count: input.employeeIds.length });
  // #96 — the floor is admin-configurable, but never below the DB constraint.
  // Client notes 2026-10-20 — whole credits only, at least the minimum.
  const { minRetainerAmount, creditPrice } = await fetchB2bSettings();
  const minAmount = minimumCreditAmount(minRetainerAmount, creditPrice);
  if (!isWholeCredits(input.amountPerEmployee, creditPrice)) {
    return { success: false, error: t("wholeCreditsRequired", { price: creditPrice }) };
  }
  if (!(input.amountPerEmployee >= minAmount)) {
    return { success: false, error: t("minAmountPerEmployee", { amount: minAmount }) };
  }
  // #42 — one billing boundary for the whole org, so every plan starts on the 1st.
  if (new Date(input.startDate).getDate() !== 1) {
    return { success: false, error: t("startDateMustBeFirstOfMonth") };
  }
  if (new Date(input.endDate) <= new Date(input.startDate)) {
    return { success: false, error: t("endDateAfterStartDate") };
  }

  // Client notes, 2026-09-17 — a plan never activates without a card to
  // charge each month.
  const admin = createAdminClient();
  const { data: billing } = await admin
    .from("organizations")
    .select("saved_card_token")
    .eq("id", org.id)
    .maybeSingle();
  if (!billing?.saved_card_token) {
    return {
      success: false,
      error: isCardcomEnabled() ? t("retainerCardRequired") : t("paymentsNotConnected"),
    };
  }

  const { data: plan, error } = await admin
    .from("org_retainer_plans")
    .insert({
      org_id: org.id,
      name,
      amount_per_employee: input.amountPerEmployee,
      start_date: input.startDate,
      end_date: input.endDate,
    })
    .select("id")
    .single();

  if (error || !plan) {
    console.error("[createRetainerPlan] insert failed:", error);
    return { success: false, error: t("retainerCreateFailed") };
  }

  const { error: memberError } = await admin.from("org_retainer_members").insert(
    input.employeeIds.map((employeeId) => ({ plan_id: plan.id, employee_id: employeeId }))
  );
  if (memberError) {
    console.error("[createRetainerPlan] members failed:", memberError);
    await admin.from("org_retainer_plans").delete().eq("id", plan.id);
    return { success: false, error: t("retainerAssignMembersFailed") };
  }

  await notifyEnrolled(admin, input.employeeIds, {
    orgName: org.tradeName || org.legalName,
    amount: input.amountPerEmployee,
    startDate: input.startDate,
    endDate: input.endDate,
  });

  // Client notes 2026-10-19/20 — the new plan and its first members, as
  // operational CRM events keyed on the plan.
  const planStatus = input.startDate > new Date().toISOString().slice(0, 10) ? "scheduled" : "active";
  const planDetails = {
    benefit_type: "heali_monthly",
    plan_id: plan.id as string,
    amount_per_employee: input.amountPerEmployee,
    start_date: input.startDate,
    end_date: input.endDate,
  };
  syncOrgEventToCrm(
    "b2b_benefit_created",
    org.id,
    { eventId: `b2b_benefit_created:monthly:${plan.id as string}`, status: planStatus },
    planDetails
  );
  syncOrgEventToCrm(
    "b2b_benefit_assigned",
    org.id,
    { eventId: `b2b_benefit_assigned:monthly:${plan.id as string}:initial`, status: planStatus },
    { ...planDetails, employee_count: input.employeeIds.length }
  );

  return { success: true };
}

/**
 * #38 — cancelling stops future charges. The plan is kept, greyed out, so the
 * billing history it produced still has a parent row.
 */
export async function cancelRetainerPlan(planId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };

  const admin = createAdminClient();
  const { error } = await admin
    .from("org_retainer_plans")
    .update({ cancelled_at: new Date().toISOString() })
    .eq("id", planId)
    .eq("org_id", org.id);
  if (error) return { success: false, error: t("retainerCancelFailed") };

  // #87 — everyone still on the plan hears it from us, not from a load that
  // never arrives.
  const { data: members } = await admin
    .from("org_retainer_members")
    .select("employee_id")
    .eq("plan_id", planId)
    .is("removed_at", null);
  await notifyStopped(
    admin,
    (members ?? []).map((m) => m.employee_id as string),
    org.tradeName || org.legalName,
    "plan_cancelled"
  );

  return { success: true };
}

/** #87 — tell affected employees their monthly load is ending. */
async function notifyStopped(
  admin: ReturnType<typeof createAdminClient>,
  employeeIds: string[],
  orgName: string,
  reason: "removed" | "plan_cancelled"
) {
  if (employeeIds.length === 0) return;
  const { data: employees } = await admin
    .from("org_employees")
    .select("full_name, email")
    .in("id", employeeIds);

  // Cancelling a plan notifies every member at once — one lookup, not N.
  const employeeLocales = await localesForEmails(
    (employees ?? []).map((e: Record<string, unknown>) => e.email as string)
  );

  await Promise.all(
    (employees ?? []).map((e: Record<string, unknown>) => {
      const employeeEmail = e.email as string;
      const template = employeeRetainerStoppedEmail({
        fullName: e.full_name as string,
        orgName,
        reason,
        locale: employeeLocales.get(employeeEmail.trim().toLowerCase()) ?? "he",
      });
      return sendEmail({
        to: employeeEmail,
        subject: template.subject,
        html: template.html,
      });
    })
  );
}

/**
 * #44 — take one employee off a plan without cancelling it.
 *
 * Recorded as `removed_at` rather than deleted: their monthly load stops from
 * the next cycle, and any credit already in their wallet stays theirs.
 */
export async function removeRetainerMember(memberId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };

  const admin = createAdminClient();
  const { data: member } = await admin
    .from("org_retainer_members")
    .select("employee_id")
    .eq("id", memberId)
    .maybeSingle();

  const { error } = await admin
    .from("org_retainer_members")
    .update({ removed_at: new Date().toISOString() })
    .eq("id", memberId);
  if (error) return { success: false, error: t("retainerRemoveMemberFailed") };

  if (member) {
    await notifyStopped(
      admin,
      [member.employee_id as string],
      org.tradeName || org.legalName,
      "removed"
    );
  }
  return { success: true };
}

/**
 * #45 — add employees to an existing plan.
 *
 * Their credit starts loading from the next billing cycle, never a prorated
 * part-month, which is the same rule a brand-new plan follows.
 */
export async function addRetainerMembers(
  planId: string,
  employeeIds: string[]
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };
  if (employeeIds.length === 0) return { success: true };

  const admin = createAdminClient();
  const { data: plan } = await admin
    .from("org_retainer_plans")
    .select("amount_per_employee, start_date, end_date")
    .eq("id", planId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!plan) return { success: false, error: t("retainerPlanNotFound") };

  // Someone previously removed can be re-added by clearing the timestamp.
  for (const employeeId of employeeIds) {
    const { data: existing } = await admin
      .from("org_retainer_members")
      .select("id")
      .eq("plan_id", planId)
      .eq("employee_id", employeeId)
      .maybeSingle();

    if (existing) {
      await admin
        .from("org_retainer_members")
        .update({ removed_at: null, added_at: new Date().toISOString() })
        .eq("id", existing.id);
    } else {
      await admin
        .from("org_retainer_members")
        .insert({ plan_id: planId, employee_id: employeeId });
    }
  }

  await notifyEnrolled(admin, employeeIds, {
    orgName: org.tradeName || org.legalName,
    amount: Number(plan.amount_per_employee),
    startDate: plan.start_date as string,
    endDate: plan.end_date as string,
  });

  // Client notes 2026-10-19/20 — more employees assigned to a plan. Each
  // addition is its own event, so the id is random rather than derived.
  syncOrgEventToCrm(
    "b2b_benefit_assigned",
    org.id,
    { status: "added_next_cycle" },
    {
      benefit_type: "heali_monthly",
      plan_id: planId,
      amount_per_employee: Number(plan.amount_per_employee),
      employee_count: employeeIds.length,
    }
  );

  return { success: true };
}

/** #45 — change the per-employee amount or the end date. */
export async function updateRetainerPlan(
  planId: string,
  changes: { amountPerEmployee?: number; endDate?: string }
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };

  const update: Record<string, unknown> = {};
  if (changes.amountPerEmployee !== undefined) {
    const { minRetainerAmount, creditPrice } = await fetchB2bSettings();
    const minAmount = minimumCreditAmount(minRetainerAmount, creditPrice);
    if (!isWholeCredits(changes.amountPerEmployee, creditPrice)) {
      return { success: false, error: t("wholeCreditsRequired", { price: creditPrice }) };
    }
    if (!(changes.amountPerEmployee >= minAmount)) {
      return { success: false, error: t("minAmountPerEmployee", { amount: minAmount }) };
    }
    update.amount_per_employee = changes.amountPerEmployee;
  }
  if (changes.endDate) {
    // #45 — an end date can't fall inside the current billing month; that
    // month is already committed and there's no prorated refund.
    const firstOfNextMonth = new Date();
    firstOfNextMonth.setDate(1);
    firstOfNextMonth.setMonth(firstOfNextMonth.getMonth() + 1);
    firstOfNextMonth.setHours(0, 0, 0, 0);
    if (new Date(changes.endDate) < firstOfNextMonth) {
      return { success: false, error: t("endDateFromNextMonth") };
    }
    update.end_date = changes.endDate;
  }
  if (Object.keys(update).length === 0) return { success: true };

  const admin = createAdminClient();
  const { error } = await admin
    .from("org_retainer_plans")
    .update(update)
    .eq("id", planId)
    .eq("org_id", org.id);
  if (error) return { success: false, error: t("retainerUpdateFailed") };
  return { success: true };
}

export interface RetainerBilling {
  /** The plan minimum per employee per month (admin setting), in whole credits' shekels. */
  minAmount: number;
  /** Shekels per credit, VAT included (client notes 2026-10-20). */
  creditPrice: number;
  /** Whether card payments are connected at all. */
  cardPayments: boolean;
  cardSaved: boolean;
  /** "MM/YY", when CardCom reported it. */
  cardExpiry: string | null;
}

/** CardCom reports a token's expiry as YYYYMMDD; people read cards as MM/YY. */
function formatCardExpiry(raw: string | null | undefined): string | null {
  const match = raw?.match(/^(\d{4})(\d{2})/);
  return match ? `${match[2]}/${match[1].slice(2)}` : null;
}

/** What the recurring-plan page needs to know about paying for a plan. */
export async function fetchRetainerBilling(): Promise<RetainerBilling | null> {
  const org = await fetchMyOrg();
  if (!org) return null;
  const [{ data }, settings] = await Promise.all([
    createAdminClient()
      .from("organizations")
      .select("saved_card_token, saved_card_expiry")
      .eq("id", org.id)
      .maybeSingle(),
    fetchB2bSettings(),
  ]);
  return {
    minAmount: minimumCreditAmount(settings.minRetainerAmount, settings.creditPrice),
    creditPrice: settings.creditPrice,
    cardPayments: isCardcomEnabled(),
    cardSaved: Boolean(data?.saved_card_token),
    cardExpiry: formatCardExpiry(data?.saved_card_expiry as string | null),
  };
}

/**
 * Save (or replace) the organisation's card on CardCom's page, for the monthly
 * charges. Nothing is charged; CardCom sends them back to this page.
 */
export async function startRetainerCardCapture(): Promise<{ success: boolean; url?: string; error?: string }> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };
  if (!isCardcomEnabled()) return { success: false, error: t("paymentsNotConnected") };

  const session = await startOrgCardCapture({
    orgId: org.id,
    orgName: org.legalName,
    contactEmail: org.contactEmail,
    productName: "שמירת כרטיס אשראי לחיוב Heali Monthly",
  });
  if ("error" in session) return { success: false, error: t("paymentStartFailed") };
  return { success: true, url: session.url };
}
