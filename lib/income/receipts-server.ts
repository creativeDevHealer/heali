import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingTableError } from "@/lib/supabase/schema-errors";
import { fetchPayoutSettings, payoutDueDate } from "@/lib/payouts/amounts";
import { isReceiptStatus, type ReceiptRow } from "./receipts";

/**
 * Reads of practitioner_receipts — client notes 2026-10-25. Every read reports
 * whether the table exists: db/migrations/2026-10-practitioner-receipts.sql
 * ships with this code but runs after the deploy, and until then the income
 * page and /admin/invoices hide the receipt UI instead of failing.
 */

export const RECEIPT_COLUMNS =
  "id, practitioner_id, period_start, period_end, file_path, file_name, amount, status, rejection_reason, submitted_at, reviewed_at, paid_at";

export function toReceiptRow(row: Record<string, unknown>, termsDays: number): ReceiptRow {
  const periodStart = String(row.period_start ?? "").slice(0, 10);
  return {
    id: row.id as string,
    periodStart,
    periodEnd: String(row.period_end ?? "").slice(0, 10),
    filePath: (row.file_path as string) ?? "",
    fileName: (row.file_name as string) || "",
    amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
    status: isReceiptStatus(row.status) ? row.status : "submitted",
    rejectionReason: (row.rejection_reason as string) ?? null,
    submittedAt: (row.submitted_at as string) ?? "",
    reviewedAt: (row.reviewed_at as string) ?? null,
    paidAt: (row.paid_at as string) ?? null,
    expectedPayDate: periodStart ? payoutDueDate(periodStart, termsDays) : "",
  };
}

export interface ReceiptsRead {
  /** False until the receipts migration has run. */
  ready: boolean;
  receipts: (ReceiptRow & { practitionerId: string })[];
  termsDays: number;
}

/**
 * Receipts filtered by therapist and/or billing month, newest month first.
 * Callers are responsible for authorisation — this uses the service role.
 */
export async function readReceipts(filter: {
  practitionerId?: string;
  periodStart?: string;
}): Promise<ReceiptsRead> {
  const admin = createAdminClient();
  let query = admin.from("practitioner_receipts").select(RECEIPT_COLUMNS);
  if (filter.practitionerId) query = query.eq("practitioner_id", filter.practitionerId);
  if (filter.periodStart) query = query.eq("period_start", filter.periodStart);

  const [{ data, error }, settings] = await Promise.all([
    query.order("period_start", { ascending: false }),
    fetchPayoutSettings(),
  ]);
  if (error) {
    if (!isMissingTableError(error)) console.error("[readReceipts] query failed:", error);
    return { ready: !isMissingTableError(error), receipts: [], termsDays: settings.payoutTermsDays };
  }
  return {
    ready: true,
    termsDays: settings.payoutTermsDays,
    receipts: (data ?? []).map((row: Record<string, unknown>) => ({
      ...toReceiptRow(row, settings.payoutTermsDays),
      practitionerId: row.practitioner_id as string,
    })),
  };
}
