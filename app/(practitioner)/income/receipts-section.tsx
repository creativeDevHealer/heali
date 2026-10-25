"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { AlertCircle, FileText, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { formatIsoDate } from "@/lib/income/period";
import { receiptFileHref, type ReceiptRow, type ReceiptStatus } from "@/lib/income/receipts";
import { fetchMyReceipts, type MyReceipts } from "./receipt-actions";

const RECEIPTS_KEY = ["practitioner-receipts"];

/** Same 10 MB / type rule the upload route enforces from the file's bytes. */
const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";
const ACCEPTED_TYPES = new Set(["application/pdf", "image/jpeg", "image/png"]);

/** Only the colour lives here; the label comes from the catalog. */
const STATUS_CLASS: Record<ReceiptStatus, string> = {
  submitted: "bg-[#fff4d6] text-[#8a5d00]",
  approved: "bg-[#e0ffed] text-[#0d8a27]",
  rejected: "bg-[#ffe0e0] text-[#a11010]",
  paid: "bg-[#e8f0ef] text-primary",
};

/** "אוקטובר 2026" / "October 2026" from an ISO month start, without UTC drift. */
function monthLabel(isoStart: string, locale: string): string {
  const [y, m] = isoStart.split("-").map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB", {
    month: "long",
    year: "numeric",
  });
}

/** The month's row replaced (or added), newest month first. */
function withReceipt(rows: ReceiptRow[], receipt: ReceiptRow): ReceiptRow[] {
  return [...rows.filter((r) => r.periodStart !== receipt.periodStart), receipt].sort((a, b) =>
    b.periodStart.localeCompare(a.periodStart)
  );
}

/**
 * The therapist's own receipt for each billing month — client notes
 * 2026-10-25: "I didn't see where the practitioner uploads a receipt — so that
 * we pay them on שוטף+40 terms for treatments performed."
 *
 * The invoice block above is Heali's summary of the month, which the therapist
 * approves; this is the accounting document Heali actually pays against
 * (Agreement §5.2 / §6.3 — "כנגד חשבונית או קבלה כדין"): a receipt from an
 * עוסק פטור, a tax invoice from an עוסק מורשה or a company. Each upload shows
 * where it stands and when the money is due — end of month + the payout terms
 * set in /admin/finance, the same date the payouts screen works to.
 */
export function ReceiptsSection() {
  const t = useTranslations("practitionerReceipts");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLDivElement>(null);

  // Null until touched, so the default month arrives with the data.
  const [periodStart, setPeriodStart] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: RECEIPTS_KEY,
    queryFn: fetchMyReceipts,
  });

  const upload = useMutation({
    mutationFn: async (vars: { file: File; periodStart: string; amount: string }) => {
      const body = new FormData();
      body.append("file", vars.file);
      body.append("periodStart", vars.periodStart);
      body.append("amount", vars.amount);
      const res = await fetch("/api/upload-practitioner-receipt", { method: "POST", body });
      const json = (await res.json().catch(() => ({}))) as { receipt?: ReceiptRow; error?: string };
      if (!res.ok || !json.receipt) throw new Error(json.error || t("errors.uploadFailed"));
      return json.receipt;
    },
    // The row appears at once as "in review"; the server's copy replaces it.
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: RECEIPTS_KEY });
      const previous = queryClient.getQueryData<MyReceipts | null>(RECEIPTS_KEY);
      const replaced = previous?.receipts.find((r) => r.periodStart === vars.periodStart);
      const parsedAmount = vars.amount.trim() === "" ? null : Number(vars.amount);
      const optimistic: ReceiptRow = {
        id: replaced?.id ?? `optimistic-${vars.periodStart}`,
        periodStart: vars.periodStart,
        periodEnd: replaced?.periodEnd ?? vars.periodStart,
        filePath: "",
        fileName: vars.file.name,
        amount: Number.isFinite(parsedAmount) ? parsedAmount : null,
        status: "submitted",
        rejectionReason: null,
        submittedAt: new Date().toISOString(),
        reviewedAt: null,
        paidAt: null,
        expectedPayDate: replaced?.expectedPayDate ?? "",
      };
      queryClient.setQueryData<MyReceipts | null>(RECEIPTS_KEY, (old) =>
        old ? { ...old, receipts: withReceipt(old.receipts, optimistic) } : old
      );
      return { previous };
    },
    onError: (err, _vars, context) => {
      queryClient.setQueryData(RECEIPTS_KEY, context?.previous);
      toast.error(err instanceof Error && err.message ? err.message : tCommon("error"));
    },
    onSuccess: (receipt) => {
      queryClient.setQueryData<MyReceipts | null>(RECEIPTS_KEY, (old) =>
        old ? { ...old, receipts: withReceipt(old.receipts, receipt) } : old
      );
      toast.success(t("uploaded"));
      setFile(null);
      setAmount("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
  });

  if (isLoading) {
    return (
      <section id="receipts" className="flex justify-center rounded-[14px] border border-border bg-white p-5">
        <Spinner />
      </section>
    );
  }
  if (!data) return null;

  const selectedPeriod = periodStart ?? data.defaultPeriod;
  const current = data.receipts.find((r) => r.periodStart === selectedPeriod);
  const locked = current?.status === "approved" || current?.status === "paid";

  const pickFile = (picked: File | null) => {
    setFileError("");
    if (!picked) {
      setFile(null);
      return;
    }
    if (picked.size > MAX_BYTES) {
      setFileError(t("fileTooLarge"));
      setFile(null);
      return;
    }
    // Some phones send no type for a photo; the server checks the bytes anyway.
    if (picked.type && !ACCEPTED_TYPES.has(picked.type)) {
      setFileError(t("fileTypeInvalid"));
      setFile(null);
      return;
    }
    setFile(picked);
  };

  const submit = () => {
    if (!file) {
      setFileError(t("fileRequired"));
      return;
    }
    upload.mutate({ file, periodStart: selectedPeriod, amount });
  };

  /** "Upload again" on a rejected row: pick that month and bring the form up. */
  const reuploadFor = (iso: string) => {
    setPeriodStart(iso);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const documentHint =
    data.vatStatus === "exempt"
      ? t("docExempt")
      : data.vatStatus === "registered" || data.vatStatus === "company"
        ? t("docRegistered")
        : null;

  return (
    <section
      id="receipts"
      className="flex scroll-mt-24 flex-col gap-4 rounded-[14px] border border-border bg-white p-4 sm:p-5"
    >
      <div>
        <h2 className="text-[18px] font-medium text-foreground">{t("title")}</h2>
        <p className="mt-1 max-w-[70ch] text-[14px] text-muted-foreground">
          {t("intro", { days: data.termsDays })}
        </p>
        {documentHint ? (
          <p className="mt-1 text-[14px] text-foreground">{documentHint}</p>
        ) : (
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] bg-[#fff6e5] p-3 text-[14px] text-[#7a5200]">
            <AlertCircle className="size-4 shrink-0" aria-hidden />
            {t("docUnknown")}
            <Link href="/profile#payment-details" className="text-primary hover:underline">
              {t("setVatStatus")}
            </Link>
          </p>
        )}
      </div>

      {!data.ready ? (
        // Before the receipts migration has run — say so rather than offer a
        // form that can only fail.
        <p className="rounded-[10px] bg-muted px-4 py-3 text-[14px] text-muted-foreground">
          {t("notReady")}
        </p>
      ) : (
        <>
          {/* Upload form — stacked on phones, a row from `sm` up. */}
          <div
            ref={formRef}
            className="flex scroll-mt-24 flex-col gap-3 rounded-[12px] border border-border-input bg-[#fafafa] p-3 sm:p-4"
          >
            <h3 className="text-[15px] font-medium text-foreground">{t("uploadTitle")}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor="receipt-period" className="text-[14px] text-foreground">
                  {t("periodLabel")}
                </label>
                <select
                  id="receipt-period"
                  value={selectedPeriod}
                  onChange={(e) => setPeriodStart(e.target.value)}
                  className="h-12 w-full min-w-0 rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
                >
                  {data.periods.map((iso) => (
                    <option key={iso} value={iso}>
                      {monthLabel(iso, locale)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor="receipt-amount" className="text-[14px] text-foreground">
                  {t("amountLabel")}
                </label>
                <Input
                  id="receipt-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
                  placeholder={t("amountPlaceholder")}
                  disabled={locked}
                />
              </div>
            </div>

            {locked ? (
              <p className="rounded-[10px] bg-[#e0ffed] px-3 py-2 text-[14px] text-[#0d8a27]">
                {t("periodLocked")}
              </p>
            ) : (
              <>
                {current && (
                  <p className="text-[13px] text-muted-foreground">{t("replacesExisting")}</p>
                )}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[14px] text-foreground">{t("fileLabel")}</span>
                  <div className="flex min-w-0 flex-wrap items-center gap-3">
                    <label
                      htmlFor="receipt-file"
                      className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-[10px] border border-border-input bg-white px-4 text-[15px] text-foreground transition-colors hover:border-primary/40"
                    >
                      <FileText className="size-4 shrink-0 text-primary" aria-hidden />
                      {t("chooseFile")}
                    </label>
                    <input
                      ref={fileInputRef}
                      id="receipt-file"
                      type="file"
                      accept={ACCEPT}
                      className="sr-only"
                      onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
                    />
                    <span className="min-w-0 flex-1 truncate text-[14px] text-muted-foreground">
                      {file ? file.name : t("noFileChosen")}
                    </span>
                  </div>
                  <span className="text-[12px] text-muted-foreground">{t("fileHint")}</span>
                  {fileError && <p className="text-[13px] text-destructive">{fileError}</p>}
                </div>
                <Button
                  onClick={submit}
                  disabled={upload.isPending}
                  className="w-full sm:w-auto sm:self-start"
                >
                  {upload.isPending ? (
                    <Spinner size="sm" className="border-white/30 border-t-white" />
                  ) : (
                    <>
                      <Upload className="size-4" aria-hidden />
                      {current ? t("reupload") : t("upload")}
                    </>
                  )}
                </Button>
              </>
            )}
          </div>

          {/* The list — cards rather than a wide table, so nothing scrolls
              sideways on a phone. */}
          <div className="flex flex-col gap-2">
            <h3 className="text-[15px] font-medium text-foreground">{t("listTitle")}</h3>
            {data.receipts.length === 0 ? (
              <p className="py-4 text-center text-[14px] text-muted-foreground">{t("empty")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.receipts.map((r) => (
                  <li
                    key={r.periodStart}
                    className="flex flex-col gap-2 rounded-[12px] border border-border-input bg-white p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[15px] font-medium text-foreground">
                        {monthLabel(r.periodStart, locale)}
                      </span>
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                          STATUS_CLASS[r.status]
                        )}
                      >
                        {t(`status.${r.status}`)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
                      {r.submittedAt && (
                        <span className="tabular-nums">
                          {t("submittedOn", { date: formatIsoDate(r.submittedAt) })}
                        </span>
                      )}
                      {r.amount !== null && (
                        <span className="tabular-nums">{t("amountOnDoc", { amount: r.amount })}</span>
                      )}
                      {r.status === "paid" && r.paidAt ? (
                        <span className="tabular-nums text-foreground">
                          {t("paidOn", { date: formatIsoDate(r.paidAt) })}
                        </span>
                      ) : (
                        r.status !== "rejected" &&
                        r.expectedPayDate && (
                          <span className="tabular-nums text-foreground">
                            {t("expectedPay", { date: formatIsoDate(r.expectedPayDate) })}
                          </span>
                        )
                      )}
                    </div>
                    {r.status === "rejected" && (
                      <p className="rounded-[8px] bg-[#ffe0e0] px-3 py-2 text-[13px] text-[#a11010]">
                        {r.rejectionReason
                          ? t("rejectedReason", { reason: r.rejectionReason })
                          : t("rejectedNoReason")}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      {r.filePath ? (
                        <a
                          href={receiptFileHref(r.filePath)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex min-w-0 items-center gap-1.5 text-[14px] text-primary hover:underline"
                        >
                          <FileText className="size-4 shrink-0" aria-hidden />
                          <span className="truncate">{r.fileName || t("viewFile")}</span>
                        </a>
                      ) : (
                        <span className="flex items-center gap-1.5 text-[14px] text-muted-foreground">
                          <Spinner size="sm" />
                          <span className="truncate">{r.fileName}</span>
                        </span>
                      )}
                      {r.status === "rejected" && data.periods.includes(r.periodStart) && (
                        <button
                          type="button"
                          onClick={() => reuploadFor(r.periodStart)}
                          className="text-[14px] font-medium text-primary hover:underline"
                        >
                          {t("reupload")}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
