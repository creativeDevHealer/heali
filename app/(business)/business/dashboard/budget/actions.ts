"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { fetchMyOrg } from "../../actions";

export type SpendKind = "gift" | "retainer";

export interface SpendRow {
  id: string;
  kind: SpendKind;
  /** Transaction date, ISO. */
  date: string;
  /** Package name for a gift; plan name for a retainer charge. */
  label: string;
  employees: number;
  perEmployee: number;
  total: number;
}

export interface SpendingSummary {
  rows: SpendRow[];
  totalSpending: number;
  /** Distinct labels present in the range — drives the filter chips (#35.8). */
  labels: string[];
}

export interface DateRange {
  from: string;
  to: string;
}

/**
 * The org's financial record — B2B notes #33–#35.
 *
 * Covers both benefit models, because "how much did we spend" has to include
 * the standing order as well as one-time gifts. Rows are filtered by the date
 * money actually moved, not the date a send was configured.
 *
 * Gift sends are counted unless the payment explicitly failed: until CardCom
 * org charges are wired every send records as `pending`, and dropping those
 * would report ₪0 spent for real gifts already delivered.
 */
export async function fetchSpending(range: DateRange): Promise<SpendingSummary> {
  const empty = { rows: [], totalSpending: 0, labels: [] };
  const org = await fetchMyOrg();
  if (!org) return empty;

  const admin = createAdminClient();
  const fromTs = `${range.from}T00:00:00.000Z`;
  const toTs = `${range.to}T23:59:59.999Z`;

  const [{ data: sends }, { data: charges }] = await Promise.all([
    admin
      .from("org_gift_sends")
      .select("id, package_label, recipient_count, amount_per_employee, total_amount, sent_at, payment_status")
      .eq("org_id", org.id)
      .not("sent_at", "is", null)
      .neq("payment_status", "failed")
      .gte("sent_at", fromTs)
      .lte("sent_at", toTs),
    admin
      .from("org_retainer_charges")
      .select("id, billing_month, member_count, amount, charged_at, status, org_retainer_plans!inner ( name, org_id, amount_per_employee )")
      .eq("org_retainer_plans.org_id", org.id)
      .eq("status", "charged")
      .gte("charged_at", fromTs)
      .lte("charged_at", toTs),
  ]);

  const giftRows: SpendRow[] = (sends ?? []).map((s: Record<string, unknown>) => ({
    id: s.id as string,
    kind: "gift",
    date: s.sent_at as string,
    label: s.package_label as string,
    employees: Number(s.recipient_count) || 0,
    perEmployee: Number(s.amount_per_employee) || 0,
    total: Number(s.total_amount) || 0,
  }));

  const retainerRows: SpendRow[] = (charges ?? []).map((c: Record<string, unknown>) => {
    const plan = c.org_retainer_plans as unknown as {
      name: string;
      amount_per_employee: string;
    };
    return {
      id: c.id as string,
      kind: "retainer",
      date: (c.charged_at as string) ?? (c.billing_month as string),
      label: plan.name,
      employees: Number(c.member_count) || 0,
      perEmployee: Number(plan.amount_per_employee) || 0,
      total: Number(c.amount) || 0,
    };
  });

  const rows = [...giftRows, ...retainerRows].sort((a, b) => b.date.localeCompare(a.date));

  return {
    rows,
    totalSpending: Number(rows.reduce((sum, r) => sum + r.total, 0).toFixed(2)),
    labels: [...new Set(rows.map((r) => r.label))],
  };
}

export interface SpendRecipient {
  fullName: string;
  email: string;
  claimed: boolean;
}

/** #35.6 — the employee list behind one spending row, for the CSV download. */
export async function fetchSpendRecipients(
  kind: SpendKind,
  id: string
): Promise<SpendRecipient[]> {
  const org = await fetchMyOrg();
  if (!org) return [];

  const admin = createAdminClient();

  if (kind === "gift") {
    // Scope through the parent send so an id from another org returns nothing.
    const { data } = await admin
      .from("org_gift_recipients")
      .select("full_name, email, claimed_at, org_gift_sends!inner ( org_id )")
      .eq("gift_send_id", id)
      .eq("org_gift_sends.org_id", org.id);

    return (data ?? []).map((r: Record<string, unknown>) => ({
      fullName: r.full_name as string,
      email: r.email as string,
      claimed: Boolean(r.claimed_at),
    }));
  }

  const { data: charge } = await admin
    .from("org_retainer_charges")
    .select("plan_id, org_retainer_plans!inner ( org_id )")
    .eq("id", id)
    .eq("org_retainer_plans.org_id", org.id)
    .maybeSingle();
  if (!charge) return [];

  const { data: members } = await admin
    .from("org_retainer_members")
    .select("org_employees ( full_name, email )")
    .eq("plan_id", charge.plan_id)
    .is("removed_at", null);

  return (members ?? []).map((m: Record<string, unknown>) => {
    const employee = m.org_employees as unknown as { full_name: string; email: string } | null;
    return {
      fullName: employee?.full_name ?? "",
      email: employee?.email ?? "",
      // Retainer credit loads automatically — there is nothing to claim.
      claimed: true,
    };
  });
}
