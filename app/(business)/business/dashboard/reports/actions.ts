"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { fetchMyOrg } from "../../actions";
import { getTranslations } from "next-intl/server";

export interface BreakdownRow {
  key: string;
  sent: number;
  booked: number;
  /** Share of recipients in this group who booked at least once, 0–100. */
  bookedPercent: number;
}

export interface ReportsSummary {
  /** #30.1 — recipients, not sending events. */
  giftsSent: number;
  /** #30.2 — share of recipients who booked at least one treatment. */
  bookedPercent: number;
  byDepartment: BreakdownRow[];
  byPackage: BreakdownRow[];
}

export interface DateRange {
  from: string;
  to: string;
}

/**
 * Engagement analytics — B2B notes #29–#32.
 *
 * Answers "is the benefit working?", so everything here is counted per
 * recipient. Booking is deliberately binary: an employee who booked six
 * sessions counts exactly the same as one who booked a single session.
 *
 * "Booked" means the recipient claimed the gift and then made at least one
 * booking — the claim is what ties an org recipient to a Heali patient
 * account, so an unclaimed gift can never register as engagement.
 */
export async function fetchReports(range: DateRange): Promise<ReportsSummary> {
  const t = await getTranslations("actionLabels");
  const empty = { giftsSent: 0, bookedPercent: 0, byDepartment: [], byPackage: [] };
  const org = await fetchMyOrg();
  if (!org) return empty;

  const admin = createAdminClient();
  const fromTs = `${range.from}T00:00:00.000Z`;
  const toTs = `${range.to}T23:59:59.999Z`;

  const { data: recipients } = await admin
    .from("org_gift_recipients")
    .select(`
      id, claimed_by,
      org_employees ( department ),
      org_gift_sends!inner ( org_id, package_label, sent_at )
    `)
    .eq("org_gift_sends.org_id", org.id)
    .not("org_gift_sends.sent_at", "is", null)
    .gte("org_gift_sends.sent_at", fromTs)
    .lte("org_gift_sends.sent_at", toTs);

  if (!recipients || recipients.length === 0) return empty;

  // One round trip for every claimer, rather than one per recipient.
  const claimerIds = [
    ...new Set(recipients.map((r) => r.claimed_by as string | null).filter(Boolean) as string[]),
  ];
  const bookedIds = new Set<string>();
  if (claimerIds.length > 0) {
    const { data: bookings } = await admin
      .from("bookings")
      .select("patient_id")
      .in("patient_id", claimerIds);
    for (const b of bookings ?? []) bookedIds.add(b.patient_id as string);
  }

  const departments = new Map<string, { sent: number; booked: number }>();
  const packages = new Map<string, { sent: number; booked: number }>();
  let booked = 0;

  for (const r of recipients) {
    const employee = r.org_employees as unknown as { department: string | null } | null;
    const send = r.org_gift_sends as unknown as { package_label: string };
    // Ad-hoc recipients typed into the wizard have no roster row and so no
    // department; they are still counted, under a visible bucket.
    const department = employee?.department || t("noDepartment");
    const didBook = Boolean(r.claimed_by && bookedIds.has(r.claimed_by as string));
    if (didBook) booked++;

    for (const [map, key] of [
      [departments, department],
      [packages, send.package_label],
    ] as const) {
      const bucket = map.get(key) ?? { sent: 0, booked: 0 };
      bucket.sent++;
      if (didBook) bucket.booked++;
      map.set(key, bucket);
    }
  }

  const toRows = (map: Map<string, { sent: number; booked: number }>): BreakdownRow[] =>
    [...map.entries()]
      .map(([key, v]) => ({
        key,
        sent: v.sent,
        booked: v.booked,
        bookedPercent: v.sent === 0 ? 0 : Math.round((v.booked / v.sent) * 100),
      }))
      .sort((a, b) => b.sent - a.sent);

  return {
    giftsSent: recipients.length,
    bookedPercent: Math.round((booked / recipients.length) * 100),
    byDepartment: toRows(departments),
    byPackage: toRows(packages),
  };
}
