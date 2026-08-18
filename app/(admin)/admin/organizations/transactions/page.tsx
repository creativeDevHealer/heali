"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, FileText } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { fetchAllTransactions, retryRetainerCharge } from "../actions";

const STATUS_META: Record<string, { labelKey: string; className: string }> = {
  paid: { labelKey: "statusPaid", className: "bg-[#e0ffed] text-[#0d8a27]" },
  charged: { labelKey: "statusCharged", className: "bg-[#e0ffed] text-[#0d8a27]" },
  pending: { labelKey: "statusPending", className: "bg-[#fff4d6] text-[#8a5d00]" },
  failed: { labelKey: "statusFailed", className: "bg-[#ffe0e0] text-[#a11010]" },
};

const FILTERS = [
  { key: "all", labelKey: "filterAll" },
  { key: "gift", labelKey: "filterGifts" },
  { key: "retainer", labelKey: "filterRetainer" },
  { key: "failed", labelKey: "filterFailed" },
] as const;

/** BCP-47 tag for the active UI language, used for every date the admin sees. */
function dateLocale(locale: string) {
  return locale === "he" ? "he-IL" : "en-GB";
}

/** #98 — every B2B transaction across all orgs, plus the billing fixes. */
export default function AdminTransactionsPage() {
  const tx = useTranslations("admin.organizations.transactions");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");

  const { data: transactions = [], isLoading } = useQuery({
    queryKey: ["admin-b2b-transactions"],
    queryFn: fetchAllTransactions,
  });

  const { mutate: retry } = useMutation({
    mutationFn: (chargeId: string) => retryRetainerCharge(chargeId),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(tx("toastRetryQueued"));
        queryClient.invalidateQueries({ queryKey: ["admin-b2b-transactions"] });
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  /**
   * The stored failure reason as a sentence.
   *
   * The retainer job runs at 03:00 with no reader in mind, so it stores a
   * marker like `unmatched:3` rather than a sentence. Anything else is either a
   * payment-provider message or a row written before the marker existed — shown
   * as-is rather than swallowed.
   */
  const failureText = (reason: string) => {
    const unmatched = /^unmatched:(\d+)$/.exec(reason);
    return unmatched ? tx("failureUnmatched", { count: unmatched[1] }) : reason;
  };

  const visible = useMemo(() => {
    if (filter === "all") return transactions;
    if (filter === "failed") return transactions.filter((t) => t.status === "failed");
    return transactions.filter((t) => t.kind === filter);
  }, [transactions, filter]);

  const total = useMemo(
    () => Number(visible.reduce((sum, t) => sum + t.total, 0).toFixed(2)),
    [visible]
  );

  return (
    <div>
      <Link
        href="/admin/organizations"
        className="mb-4 inline-flex items-center gap-1.5 text-[14px] text-primary hover:underline"
      >
        {/* Arrow flips in RTL so "back" points the way the eye reads */}
        <ArrowRight className="size-4 rotate-180" />
        {tx("backToOrganizations")}
      </Link>

      <h1 className="mb-2 text-[28px] font-bold text-black md:text-[36px]">{tx("title")}</h1>
      <p className="mb-6 text-[14px] text-muted-foreground">{tx("subtitle")}</p>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            aria-pressed={filter === f.key}
            className={cn(
              "rounded-full border px-4 py-1.5 text-[14px] transition-colors",
              filter === f.key
                ? "border-primary bg-primary text-white"
                : "border-border-input bg-white text-foreground hover:border-primary/40"
            )}
          >
            {tx(f.labelKey)}
          </button>
        ))}
        <span className="ms-auto text-[15px] tabular-nums text-muted-foreground">
          {tx("totalLabel")} <strong className="text-black">₪{total}</strong>
        </span>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-[12px] border border-border bg-white py-12 text-center text-muted-foreground">
          {tx("empty")}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[12px] border border-border bg-white">
          <table className="w-full min-w-[860px] text-[14px]">
            <thead>
              <tr className="border-b border-border text-[13px] text-muted-foreground">
                <th className="px-4 py-3 text-start font-medium">{tx("colDate")}</th>
                <th className="px-4 py-3 text-start font-medium">{tx("colOrg")}</th>
                <th className="px-4 py-3 text-start font-medium">{tx("colDetails")}</th>
                <th className="px-4 py-3 text-start font-medium">{tx("colEmployees")}</th>
                <th className="px-4 py-3 text-start font-medium">{tx("colAmount")}</th>
                <th className="px-4 py-3 text-start font-medium">{tx("colStatus")}</th>
                <th className="px-4 py-3 text-start font-medium">{tx("colInvoice")}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const meta = STATUS_META[row.status];
                const statusLabel = meta ? tx(meta.labelKey) : row.status;
                const statusClass = meta?.className ?? "bg-muted text-foreground";
                return (
                  <tr key={`${row.kind}-${row.id}`} className="border-b border-border/50 last:border-0">
                    <td className="px-4 py-3 tabular-nums text-muted-foreground">
                      {new Date(row.date).toLocaleDateString(dateLocale(locale))}
                    </td>
                    <td className="px-4 py-3 text-black">{row.orgName}</td>
                    <td className="px-4 py-3 text-foreground">
                      {row.label}
                      {row.failureReason && (
                        <span className="block text-[13px] text-destructive">
                          {failureText(row.failureReason)}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-foreground">{row.employees}</td>
                    <td className="px-4 py-3 font-medium tabular-nums text-black">₪{row.total}</td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                          statusClass
                        )}
                      >
                        {statusLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {/* Re-issuing an invoice is re-rendering it — the document
                          is generated from the transaction, never stored stale. */}
                      <Link
                        href={`/business/dashboard/budget/invoice/${row.kind}/${row.id}`}
                        className="flex items-center gap-1.5 text-primary hover:underline"
                      >
                        <FileText className="size-4" />
                        {tx("issueInvoice")}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      {row.kind === "retainer" && row.status === "failed" && (
                        <button
                          type="button"
                          onClick={() => retry(row.id)}
                          className="text-[13px] text-primary hover:underline"
                        >
                          {tx("retry")}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
