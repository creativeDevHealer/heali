"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Bell, Check, Wallet } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { formatIsoDate, periodFor, resolveCurrentPeriod } from "@/lib/income/period";
import {
  fetchInvoiceTracking,
  approveInvoiceAsAdmin,
  markInvoicePaid,
  remindPractitioner,
} from "./actions";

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
          <table className="w-full min-w-[820px] text-[14px]">
            <thead>
              <tr className="border-b border-border text-[13px] text-muted-foreground">
                <th className="px-4 py-3 text-start font-medium">{t("colTherapist")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colVerifiedSessions")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colAmount")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colSubmitted")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colSubmittedAt")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colStatus")}</th>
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
    </div>
  );
}
