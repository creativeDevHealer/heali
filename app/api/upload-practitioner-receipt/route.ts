import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkUploadFile, uploadProblemMessage } from "@/lib/storage/upload-validation";
import { isMissingTableError } from "@/lib/supabase/schema-errors";
import { checkRateLimit } from "@/lib/rate-limit";
import { notifyAdmins } from "@/lib/bookings/notify";
import { fetchPayoutSettings } from "@/lib/payouts/amounts";
import { receiptPeriods } from "@/lib/income/receipts";
import { RECEIPT_COLUMNS, toReceiptRow } from "@/lib/income/receipts-server";

// PRIVATE bucket, shared with the onboarding client invoices and references —
// a receipt carries the therapist's business number and bank details, so it is
// never given a public URL. Served through /api/client-document (owner or admin).
const BUCKET = "client-documents";
const SUBPATH = "receipts";

/**
 * The therapist uploads their own receipt / tax invoice for a billing month —
 * client notes 2026-10-25 ("so that we pay them on שוטף+40"). Stores the file
 * and records it in one request, so a file never lands without its row: the
 * row is checked first and the file is removed again if the write fails.
 *
 * Form fields: `file` (PDF or a photo, up to 10 MB — the same check as the
 * client-invoice upload), `periodStart` (YYYY-MM-01, one of the last six
 * billing months) and an optional `amount` (the total on the document).
 */
export async function POST(request: Request) {
  // `error` is rendered straight into a toast, so it is user copy.
  const t = await getTranslations("actionErrors");
  const tReceipts = await getTranslations("practitionerReceipts.errors");

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: t("notSignedIn") }, { status: 401 });

    const admin = createAdminClient();
    const { data: profile } = await admin
      .from("practitioner_profiles")
      .select("id, display_name")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!profile) return NextResponse.json({ error: t("noPermission") }, { status: 403 });

    const formData = await request.formData();
    const periodStart = String(formData.get("periodStart") ?? "");
    const period = receiptPeriods().find((p) => p.start === periodStart);
    if (!period) {
      return NextResponse.json({ error: tReceipts("invalidPeriod") }, { status: 400 });
    }

    const rawAmount = String(formData.get("amount") ?? "").trim();
    const amount = rawAmount === "" ? null : Number(rawAmount);
    if (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000)) {
      return NextResponse.json({ error: tReceipts("invalidAmount") }, { status: 400 });
    }

    // Before the upload: is there a table to record it in, and is this month
    // still open? An approved or paid receipt is what Heali pays against, so it
    // can't be swapped from under the admin who checked it.
    const { data: existing, error: existingError } = await admin
      .from("practitioner_receipts")
      .select("id, status, file_path")
      .eq("practitioner_id", profile.id)
      .eq("period_start", period.start)
      .maybeSingle();
    if (existingError) {
      if (isMissingTableError(existingError)) {
        return NextResponse.json({ error: tReceipts("notReady") }, { status: 503 });
      }
      console.error("[upload-practitioner-receipt] lookup failed:", existingError);
      return NextResponse.json({ error: t("fileUploadFailed") }, { status: 500 });
    }
    if (existing && (existing.status === "approved" || existing.status === "paid")) {
      return NextResponse.json({ error: tReceipts("alreadyApproved") }, { status: 409 });
    }

    // Every upload notifies every admin; a stuck button shouldn't flood them.
    const limit = await checkRateLimit({
      bucket: "practitioner-receipt-upload",
      max: 10,
      windowSeconds: 60 * 60,
      identifier: user.id,
    });
    if (!limit.success) {
      return NextResponse.json({ error: tReceipts("rateLimited") }, { status: 429 });
    }

    // PRD §12.1 — checked from the file's own bytes; the stored extension and
    // content type come from that check, never from the browser.
    const entry = formData.get("file");
    const upload = await checkUploadFile(entry, "document");
    if (!upload.ok) {
      return NextResponse.json(
        { error: await uploadProblemMessage(upload.problem, "document") },
        { status: upload.problem === "tooLarge" ? 413 : 400 }
      );
    }

    const path = `${SUBPATH}/${user.id}/${Date.now()}.${upload.extension}`;
    const { error: uploadError } = await admin.storage
      .from(BUCKET)
      .upload(path, upload.buffer, { contentType: upload.contentType });
    if (uploadError) {
      console.error("[upload-practitioner-receipt] storage upload failed:", uploadError);
      return NextResponse.json({ error: t("fileUploadFailed") }, { status: 500 });
    }

    const now = new Date().toISOString();
    // A re-upload (after a rejection, or a corrected file before review)
    // replaces the month's row and goes back to review.
    const { data: saved, error: saveError } = await admin
      .from("practitioner_receipts")
      .upsert(
        {
          practitioner_id: profile.id,
          period_start: period.start,
          period_end: period.end,
          file_path: path,
          file_name: (entry as File).name.slice(0, 200),
          amount,
          status: "submitted",
          rejection_reason: null,
          submitted_at: now,
          reviewed_at: null,
          reviewed_by: null,
          paid_at: null,
          updated_at: now,
        },
        { onConflict: "practitioner_id,period_start" }
      )
      .select(RECEIPT_COLUMNS)
      .single();

    if (saveError || !saved) {
      console.error("[upload-practitioner-receipt] save failed:", saveError);
      await admin.storage.from(BUCKET).remove([path]);
      return NextResponse.json({ error: t("fileUploadFailed") }, { status: 500 });
    }

    // The replaced file is referenced by nothing any more.
    if (existing?.file_path && existing.file_path !== path) {
      await admin.storage.from(BUCKET).remove([existing.file_path as string]);
    }

    // Lands in /admin/invoices and the pending queue; the notification is the
    // nudge. The ISO start, not a label: every admin reads the month in their
    // own language.
    await notifyAdmins("receipt_submitted", {
      practitionerId: profile.id,
      name: (profile.display_name as string) ?? null,
      periodStart: period.start,
      amount,
    });

    const settings = await fetchPayoutSettings();
    return NextResponse.json({ receipt: toReceiptRow(saved, settings.payoutTermsDays) });
  } catch (err) {
    console.error("[upload-practitioner-receipt] route threw:", err);
    return NextResponse.json({ error: t("fileUploadFailed") }, { status: 500 });
  }
}
