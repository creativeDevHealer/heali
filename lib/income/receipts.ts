/**
 * The therapist's own monthly receipt — client notes 2026-10-25 ("I didn't see
 * where the practitioner uploads a receipt — so that we pay them on שוטף+40").
 *
 * Plain types and period helpers shared by the income page, the upload route
 * and /admin/invoices. Lives outside the server-actions files because a
 * `"use server"` module may only export async functions.
 */

import { periodFor, resolveCurrentPeriod, type BillingPeriod } from "./period";

export type ReceiptStatus = "submitted" | "approved" | "rejected" | "paid";

export const RECEIPT_STATUSES: readonly ReceiptStatus[] = ["submitted", "approved", "rejected", "paid"];

export interface ReceiptRow {
  id: string;
  /** First day of the billing month, ISO. */
  periodStart: string;
  periodEnd: string;
  /** Path in the private bucket; opened through /api/client-document. */
  filePath: string;
  fileName: string;
  /** The total on the document as the therapist typed it, if they did. */
  amount: number | null;
  status: ReceiptStatus;
  rejectionReason: string | null;
  submittedAt: string;
  reviewedAt: string | null;
  paidAt: string | null;
  /**
   * "שוטף + X" — the last day of the billing month plus the payout terms
   * (platform_settings.payout_terms_days), the same rule the payouts screen
   * dates each session by. YYYY-MM-DD.
   */
  expectedPayDate: string;
}

/** How many billing months back a receipt can still be uploaded for. */
const UPLOAD_WINDOW_MONTHS = 6;

/**
 * The months a receipt can be uploaded for, newest first: the month My Income
 * currently shows (lib/income/period.ts — last month until the 10th, then the
 * running one) and the five before it, so a late receipt still has a home.
 */
export function receiptPeriods(today = new Date()): BillingPeriod[] {
  // Split rather than `new Date(iso)`, which parses as UTC and can land on the
  // previous month west of Greenwich.
  const [year, month] = resolveCurrentPeriod(today).period.start.split("-").map(Number);
  return Array.from({ length: UPLOAD_WINDOW_MONTHS }, (_, i) => {
    const d = new Date(year, month - 1 - i, 1);
    return periodFor(d.getFullYear(), d.getMonth());
  });
}

/**
 * The month a receipt is most likely for: the one that just ended. A receipt is
 * issued after the treatments, so the running month is rarely the right pick.
 */
export function defaultReceiptPeriod(today = new Date()): string {
  const d = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  return periodFor(d.getFullYear(), d.getMonth()).start;
}

/** Where a stored receipt opens — the signed-URL redirect, owner or admin only. */
export function receiptFileHref(filePath: string): string {
  return `/api/client-document?path=${encodeURIComponent(filePath)}`;
}

export function isReceiptStatus(value: unknown): value is ReceiptStatus {
  return typeof value === "string" && (RECEIPT_STATUSES as readonly string[]).includes(value);
}
