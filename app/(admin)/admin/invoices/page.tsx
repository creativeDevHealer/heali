"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Bell, Check, FileText, Wallet, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { formatIsoDate, periodFor, resolveCurrentPeriod } from "@/lib/income/period";
import { receiptFileHref, type ReceiptStatus } from "@/lib/income/receipts";
import {
  fetchInvoiceTracking,
  approveInvoiceAsAdmin,
  markInvoicePaid,
  remindPractitioner,
  approveReceipt,
  rejectReceipt,
  markReceiptPaid,
  type InvoiceTracking,
} from "./actions";

/** Receipt badge colours; the label comes from `adminReceipts.status`. */
const RECEIPT_STATUS_CLASS: Record<ReceiptStatus, string> = {
  submitted: "bg-[#fff4d6] text-[#8a5d00]",
  approved: "bg-[#e0ffed] text-[#0d8a27]",
  rejected: "bg-[#ffe0e0] text-[#a11010]",
  paid: "bg-[#e8f0ef] text-primary",
};

/** The last 12 billing months, newest first. */
function recentPeriods() {
  const anchor = resolveCurrentPeriod().period;
  const base = new Date(anchor.start);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
    return periodFor(d.getFullYear(), d.getMonth());
  });
}

/** Only the colour lives here; the label is resolved through next-intl. */
const STATUS_META = {
  draft: { labelKey: "statusNotSubmitted", className: "bg-[#ffe0e0] text-[#a11010]" },
  pending_approval: { labelKey: "statusPendingApproval", className: "bg-[#fff4d6] text-[#8a5d00]" },
  approved: { labelKey: "statusApproved", className: "bg-[#e0ffed] text-[#0d8a27]" },
} as const;

/** T72 — per-month view of who submitted a receipt and who hasn't. */
export default function AdminInvoicesPage() {
  const t = useTranslations("admin.invoices");
  const tReceipts = useTranslations("adminReceipts");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [periods] = useState(recentPeriods);
  const [periodStart, setPeriodStart] = useState(periods[0].start);

  /** The billing month written in the reader's language, not a Hebrew constant. */
  const monthLabel = (isoStart: string) =>
    new Date(isoStart).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB", {
      month: "long",
      year: "numeric",
    });

  const { data, isLoading } = useQuery({
    queryKey: ["admin-invoice-tracking", periodStart],
    queryFn: () => fetchInvoiceTracking(periodStart),
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["admin-invoice-tracking", periodStart] });

  const { mutate: approve } = useMutation({
    mutationFn: (invoiceId: string) => approveInvoiceAsAdmin(invoiceId),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("toastApproved"));
        refresh();
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  const { mutate: markPaid } = useMutation({
    mutationFn: (invoiceId: string) => markInvoicePaid(invoiceId),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("toastMarkedPaid"));
        refresh();
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  const { mutate: remind } = useMutation({
    mutationFn: (practitionerId: string) =>
      remindPractitioner(practitionerId, data?.period.label ?? ""),
    onSuccess: (result) => {
      if (result.success) toast.success(t("toastReminderSent"));
      else toast.error(result.error ?? tCommon("error"));
    },
  });

  // ── Receipts — client notes 2026-10-25 ──────────────────────────────────
  // One mutation for the three decisions. The row's badge moves at once; a
  // refusal from the server puts it back.
  const trackingKey = ["admin-invoice-tracking", periodStart];
  const [rejecting, setRejecting] = useState<{ receiptId: string; name: string } | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  type ReceiptVars = { receiptId: string; next: ReceiptStatus; reason?: string };
  const receiptDecision = useMutation({
    mutationFn: ({ receiptId, next, reason }: ReceiptVars) =>
      next === "approved"
        ? approveReceipt(receiptId)
        : next === "rejected"
          ? rejectReceipt(receiptId, reason ?? "")
          : markReceiptPaid(receiptId),
    onMutate: async ({ receiptId, next, reason }) => {
      await queryClient.cancelQueries({ queryKey: trackingKey });
      const previous = queryClient.getQueryData<InvoiceTracking | null>(trackingKey);
      const now = new Date().toISOString();
      queryClient.setQueryData<InvoiceTracking | null>(trackingKey, (old) =>
        old
          ? {
              ...old,
              rows: old.rows.map((row) =>
                row.receipt?.id === receiptId
                  ? {
                      ...row,
                      receipt: {
                        ...row.receipt,
                        status: next,
                        rejectionReason: next === "rejected" ? (reason ?? null) : null,
                        paidAt: next === "paid" ? now : row.receipt.paidAt,
                      },
                      // Paying the receipt pays the month's approved invoice too.
                      paidAt: next === "paid" && row.status === "approved" ? now : row.paidAt,
                    }
                  : row
              ),
            }
          : old
      );
      return { previous };
    },
    onError: (err, _vars, context) => {
      console.error("[receiptDecision]", err);
      queryClient.setQueryData(trackingKey, context?.previous);
      toast.error(tCommon("error"));
    },
    onSuccess: (result, { next }, context) => {
      if (!result.success) {
        queryClient.setQueryData(trackingKey, context?.previous);
        toast.error(result.error ?? tCommon("error"));
        return;
      }
      toast.success(
        next === "approved"
          ? tReceipts("toastApproved")
          : next === "rejected"
            ? tReceipts("toastRejected")
            : tReceipts("toastPaid")
      );
    },
  });

  const submitReject = () => {
    if (!rejecting || rejectReason.trim().length < 3) return;
    receiptDecision.mutate({ receiptId: rejecting.receiptId, next: "rejected", reason: rejectReason });
    setRejecting(null);
    setRejectReason("");
  };

  return (
    <div>
      <h1 className="mb-2 text-[28px] font-bold text-black md:text-[36px]">{t("title")}</h1>
      <p className="mb-6 text-[14px] text-muted-foreground">{t("subtitle")}</p>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select
          value={periodStart}
          onChange={(e) => setPeriodStart(e.target.value)}
          aria-label={t("billingPeriod")}
          className="h-12 rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
        >
          {periods.map((p) => (
            <option key={p.start} value={p.start}>
              {monthLabel(p.start)}
            </option>
          ))}
        </select>
        {data && (
          <span className="text-[15px] text-muted-foreground">
            {t.rich("summary", {
              submitted: data.submittedCount,
              total: data.rows.length,
              amount: data.totalAmount,
              strong: (chunks) => (
                <strong className="tabular-nums text-black">{chunks}</strong>
              ),
            })}
          </span>
        )}
        {/* "שוטף + X" — when this month's money is due. */}
        {data?.expectedPayDate && (
          <span className="text-[15px] text-muted-foreground">
            {tReceipts("expectedPayDate", { date: formatIsoDate(data.expectedPayDate) })}
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : !data || data.rows.length === 0 ? (
        <div className="rounded-[12px] border border-border bg-white py-12 text-center text-muted-foreground">
          {t("empty")}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[12px] border border-border bg-white">
          <table
            className={cn("w-full text-[14px]", data.receiptsReady ? "min-w-[1040px]" : "min-w-[820px]")}
          >
            <thead>
              <tr className="border-b border-border text-[13px] text-muted-foreground">
                <th className="px-4 py-3 text-start font-medium">{t("colTherapist")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colVerifiedSessions")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colAmount")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colSubmitted")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colSubmittedAt")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colStatus")}</th>
                {/* Hidden until the receipts migration has run. */}
                {data.receiptsReady && (
                  <th className="px-4 py-3 text-start font-medium">{tReceipts("colReceipt")}</th>
                )}
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.practitionerId} className="border-b border-border/50 last:border-0">
                  <td className="px-4 py-3">
                    <Link
                      href={`/admin/practitioners/${row.practitionerId}`}
                      className="text-black hover:underline"
                    >
                      {row.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-black">{row.sessions}</td>
                  <td className="px-4 py-3 font-medium tabular-nums text-black">₪{row.amount}</td>
                  <td className="px-4 py-3 text-foreground">
                    {row.submitted ? tCommon("yes") : tCommon("no")}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">
                    {row.submittedAt ? formatIsoDate(row.submittedAt) : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                        row.paidAt
                          ? "bg-[#e8f0ef] text-primary"
                          : STATUS_META[row.status].className
                      )}
                    >
                      {row.paidAt ? t("statusPaid") : t(STATUS_META[row.status].labelKey)}
                    </span>
                  </td>
                  {data.receiptsReady && (
                    <td className="px-4 py-3">
                      {row.receipt ? (
                        <div className="flex flex-col items-start gap-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <a
                              href={receiptFileHref(row.receipt.filePath)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1 text-[13px] text-primary hover:underline"
                            >
                              <FileText className="size-3.5" aria-hidden />
                              {tReceipts("view")}
                            </a>
                            <span
                              className={cn(
                                "rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                                RECEIPT_STATUS_CLASS[row.receipt.status]
                              )}
                            >
                              {tReceipts(`status.${row.receipt.status}`)}
                            </span>
                          </div>
                          {row.receipt.amount !== null && (
                            <span
                              className={cn(
                                "text-[12px] tabular-nums",
                                // A stated total that differs from what the
                                // sessions add up to is what to look at first.
                                Math.abs(row.receipt.amount - row.amount) > 0.5
                                  ? "font-medium text-[#a11010]"
                                  : "text-muted-foreground"
                              )}
                            >
                              {tReceipts("statedAmount", { amount: row.receipt.amount })}
                            </span>
                          )}
                          {row.receipt.status === "rejected" && row.receipt.rejectionReason && (
                            <span className="max-w-[220px] text-[12px] text-muted-foreground">
                              {row.receipt.rejectionReason}
                            </span>
                          )}
                          <div className="flex flex-wrap items-center gap-3">
                            {(row.receipt.status === "submitted" || row.receipt.status === "rejected") && (
                              <button
                                type="button"
                                onClick={() =>
                                  receiptDecision.mutate({ receiptId: row.receipt!.id, next: "approved" })
                                }
                                className="flex items-center gap-1 text-[13px] text-primary hover:underline"
                              >
                                <Check className="size-3.5" aria-hidden />
                                {tReceipts("approve")}
                              </button>
                            )}
                            {(row.receipt.status === "submitted" || row.receipt.status === "approved") && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectReason("");
                                  setRejecting({ receiptId: row.receipt!.id, name: row.name });
                                }}
                                className="flex items-center gap-1 text-[13px] text-destructive hover:underline"
                              >
                                <X className="size-3.5" aria-hidden />
                                {tReceipts("reject")}
                              </button>
                            )}
                            {row.receipt.status === "approved" && (
                              <button
                                type="button"
                                onClick={() =>
                                  receiptDecision.mutate({ receiptId: row.receipt!.id, next: "paid" })
                                }
                                className="flex items-center gap-1 text-[13px] text-primary hover:underline"
                              >
                                <Wallet className="size-3.5" aria-hidden />
                                {tReceipts("markPaid")}
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">{tReceipts("none")}</span>
                      )}
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      {!row.submitted && (
                        <button
                          type="button"
                          onClick={() => remind(row.practitionerId)}
                          className="flex items-center gap-1.5 text-[13px] text-primary hover:underline"
                        >
                          <Bell className="size-3.5" />
                          {t("remind")}
                        </button>
                      )}
                      {row.status === "pending_approval" && row.invoiceId && (
                        <button
                          type="button"
                          onClick={() => approve(row.invoiceId!)}
                          className="flex items-center gap-1.5 text-[13px] text-primary hover:underline"
                        >
                          <Check className="size-3.5" />
                          {t("approve")}
                        </button>
                      )}
                      {row.status === "approved" && !row.paidAt && row.invoiceId && (
                        <button
                          type="button"
                          onClick={() => markPaid(row.invoiceId!)}
                          className="flex items-center gap-1.5 text-[13px] text-primary hover:underline"
                        >
                          <Wallet className="size-3.5" />
                          {t("markPaid")}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Rejecting a receipt needs a reason — it is what the therapist reads. */}
      <Dialog
        open={rejecting !== null}
        onOpenChange={(open) => {
          if (!open) setRejecting(null);
        }}
      >
        <DialogContent showCloseButton={false} className="text-start">
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle>{tReceipts("rejectTitle")}</DialogTitle>
            <DialogDescription>
              {tReceipts("rejectDescription", { name: rejecting?.name ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <label htmlFor="receipt-reject-reason" className="sr-only">
            {tReceipts("rejectReasonLabel")}
          </label>
          <Textarea
            id="receipt-reject-reason"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder={tReceipts("rejectReasonPlaceholder")}
            maxLength={500}
            className="min-h-[120px] text-[15px]"
          />
          {/* Confirm first in DOM = visual right in RTL. */}
          <DialogFooter className="flex-row justify-start gap-2 sm:justify-start">
            <Button
              variant="destructive"
              onClick={submitReject}
              disabled={rejectReason.trim().length < 3}
            >
              {tReceipts("rejectConfirm")}
            </Button>
            <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => setRejecting(null)}>
              {tCommon("cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
