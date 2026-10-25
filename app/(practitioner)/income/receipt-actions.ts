"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readReceipts } from "@/lib/income/receipts-server";
import { defaultReceiptPeriod, receiptPeriods, type ReceiptRow } from "@/lib/income/receipts";

export interface MyReceipts {
  /** False until db/migrations/2026-10-practitioner-receipts.sql has run. */
  ready: boolean;
  /** "שוטף + X" — the X, from /admin/finance. */
  termsDays: number;
  /** Decides which document is asked for: a receipt or a tax invoice. */
  vatStatus: string;
  receipts: ReceiptRow[];
  /** Months a receipt can be uploaded for, newest first (ISO starts). */
  periods: string[];
  defaultPeriod: string;
}

/**
 * The receipts block on My Income — client notes 2026-10-25. The upload itself
 * goes through /api/upload-practitioner-receipt (a multipart body; a server
 * action caps the request far below a 10 MB scan).
 */
export async function fetchMyReceipts(): Promise<MyReceipts | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!profile) return null;

  const [read, { data: business }] = await Promise.all([
    readReceipts({ practitionerId: profile.id as string }),
    admin
      .from("practitioner_bank_details")
      .select("vat_status")
      .eq("practitioner_id", profile.id)
      .maybeSingle(),
  ]);

  const periods = receiptPeriods().map((p) => p.start);
  const fallback = defaultReceiptPeriod();
  return {
    ready: read.ready,
    termsDays: read.termsDays,
    vatStatus: (business?.vat_status as string) ?? "",
    receipts: read.receipts,
    periods,
    defaultPeriod: periods.includes(fallback) ? fallback : periods[0],
  };
}
