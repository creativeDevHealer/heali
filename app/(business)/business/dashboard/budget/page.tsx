"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Download } from "lucide-react";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shared/empty-state";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { downloadCsv } from "@/lib/csv/employees";
import { buildSpendingRecipientsCsv } from "@/lib/csv/spending";
import { fetchSpending, fetchSpendRecipients, type SpendRow } from "./actions";

/** Default window: the current calendar year to date. */
function defaultRange() {
  const now = new Date();
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
      d.getDate()
    ).padStart(2, "0")}`;
  return { from: `${now.getFullYear()}-01-01`, to: iso(now) };
}

/** Stable badge colour per package label, so a package looks the same every row. */
const BADGE_COLORS = [
  "bg-[#e8f0ef] text-primary",
  "bg-[#fff4d6] text-[#8a5d00]",
  "bg-[#e0ecff] text-[#1e40af]",
  "bg-[#ffe8ef] text-[#a11043]",
  "bg-[#e0ffed] text-[#0d8a27]",
];

function badgeClass(label: string) {
  let hash = 0;
  for (let i = 0; i < label.length; i++) hash = (hash * 31 + label.charCodeAt(i)) % 997;
  return BADGE_COLORS[hash % BADGE_COLORS.length];
}

export default function BudgetPage() {
  const t = useTranslations("business.budget");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const dateLocale = locale === "he" ? "he-IL" : "en-GB";
  const [range, setRange] = useState(defaultRange);
  const [activeLabel, setActiveLabel] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["org-spending", range.from, range.to],
    queryFn: () => fetchSpending(range),
  });

  // #35.8 — chips narrow the table; the stat card follows the same filter so
  // the number on screen always explains the rows under it.
  const rows = useMemo(
    () => (activeLabel ? (data?.rows ?? []).filter((r) => r.label === activeLabel) : data?.rows ?? []),
    [data, activeLabel]
  );
  const total = useMemo(
    () => Number(rows.reduce((sum, r) => sum + r.total, 0).toFixed(2)),
    [rows]
  );

  const handleDownloadList = async (row: SpendRow) => {
    const recipients = await fetchSpendRecipients(row.kind, row.id);
    if (recipients.length === 0) {
      toast.error(t("noRecipients"));
      return;
    }
    downloadCsv(
      `heali-${row.label}-${row.date.slice(0, 10)}.csv`,
      buildSpendingRecipientsCsv(recipients, {
        fullName: t("csvFullName"),
        email: t("csvEmail"),
        claimed: t("csvClaimed"),
        yes: tCommon("yes"),
        no: tCommon("no"),
      })
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-[28px] font-semibold text-foreground md:text-[34px]">{t("title")}</h1>

      {/* #33 — date range filter, identical to Reports */}
      <div className="grid gap-4 rounded-[14px] border border-border bg-white p-5 sm:grid-cols-2">
        <FormField label={t("rangeFrom")} htmlFor="from">
          <Input
            id="from"
            type="date"
            value={range.from}
            max={range.to}
            onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
          />
        </FormField>
        <FormField label={t("rangeTo")} htmlFor="to">
          <Input
            id="to"
            type="date"
            value={range.to}
            min={range.from}
            onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
          />
        </FormField>
      </div>

      {/* #34 — total spending in the selected range */}
      <div className="rounded-[14px] border border-border bg-white p-5">
        <p className="text-[32px] font-semibold tabular-nums text-foreground">₪{total}</p>
        <p className="mt-1 text-[14px] text-muted-foreground">{t("totalLabel")}</p>
      </div>

      {(data?.labels.length ?? 0) > 0 && (
        <div className="flex flex-wrap gap-2">
          <Chip active={activeLabel === null} onClick={() => setActiveLabel(null)}>
            {tCommon("all")}
          </Chip>
          {data!.labels.map((label) => (
            <Chip
              key={label}
              active={activeLabel === label}
              onClick={() => setActiveLabel(activeLabel === label ? null : label)}
            >
              {label}
            </Chip>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title={t("emptyTitle")} description={t("emptyDescription")} />
      ) : (
        /* #35 — purchase history */
        <div className="overflow-x-auto rounded-[14px] border border-border bg-white">
          <table className="w-full min-w-[760px] text-[15px]">
            <thead>
              <tr className="border-b border-border text-[14px] text-muted-foreground">
                <th className="px-4 py-3 text-start font-normal">{t("colDate")}</th>
                <th className="px-4 py-3 text-start font-normal">{t("colGiftType")}</th>
                <th className="px-4 py-3 text-start font-normal">{t("colEmployees")}</th>
                <th className="px-4 py-3 text-start font-normal">{t("colPerEmployee")}</th>
                <th className="px-4 py-3 text-start font-normal">{t("colTotal")}</th>
                <th className="px-4 py-3 text-start font-normal">{t("colList")}</th>
                <th className="px-4 py-3 text-start font-normal">{t("colInvoice")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.kind}-${row.id}`} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">
                    {new Date(row.date).toLocaleDateString(dateLocale)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[13px] font-medium",
                        badgeClass(row.label)
                      )}
                    >
                      {row.label}
                    </span>
                    {row.kind === "retainer" && (
                      <span className="ms-2 text-[13px] text-muted-foreground">
                        {t("recurringBenefit")}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-foreground">{row.employees}</td>
                  <td className="px-4 py-3 tabular-nums text-foreground">₪{row.perEmployee}</td>
                  <td className="px-4 py-3 font-medium tabular-nums text-foreground">
                    ₪{row.total}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => handleDownloadList(row)}
                      className="flex items-center gap-1.5 text-[14px] text-primary hover:underline"
                    >
                      <Download className="size-4" />
                      {t("download")}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/business/dashboard/budget/invoice/${row.kind}/${row.id}`}
                      className="flex items-center gap-1.5 text-[14px] text-primary hover:underline"
                    >
                      <Download className="size-4" />
                      {t("download")}
                    </Link>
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

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-full border px-4 py-1.5 text-[14px] transition-colors",
        active
          ? "border-primary bg-primary text-white"
          : "border-border-input bg-white text-foreground hover:border-primary/40"
      )}
    >
      {children}
    </button>
  );
}
