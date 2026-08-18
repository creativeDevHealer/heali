"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shared/empty-state";
import { fetchReports, type BreakdownRow } from "./actions";

function defaultRange() {
  const now = new Date();
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
      d.getDate()
    ).padStart(2, "0")}`;
  return { from: `${now.getFullYear()}-01-01`, to: iso(now) };
}

export default function ReportsPage() {
  const t = useTranslations("business.reports");
  const [range, setRange] = useState(defaultRange);

  const { data, isLoading } = useQuery({
    queryKey: ["org-reports", range.from, range.to],
    queryFn: () => fetchReports(range),
  });

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] font-semibold text-foreground md:text-[34px]">{t("title")}</h1>
        <p className="mt-1 text-[15px] text-muted-foreground">{t("subtitle")}</p>
      </div>

      {/* #29 — date range filter; every card and chart below follows it */}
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

      {/* #30 — the two aggregate totals the charts below break down */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-[14px] border border-border bg-white p-5">
          <p className="text-[32px] font-semibold tabular-nums text-foreground">
            {data?.giftsSent ?? 0}
          </p>
          <p className="mt-1 text-[14px] text-muted-foreground">{t("giftsSent")}</p>
        </div>
        <div className="rounded-[14px] border border-border bg-white p-5">
          <p className="text-[32px] font-semibold tabular-nums text-foreground">
            {data?.bookedPercent ?? 0}%
          </p>
          <p className="mt-1 text-[14px] text-muted-foreground">{t("bookedAtLeastOne")}</p>
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : (data?.giftsSent ?? 0) === 0 ? (
        <EmptyState title={t("emptyTitle")} description={t("emptyDescription")} />
      ) : (
        /* #31 — four charts: counts and redemption rate, by department and by package */
        <div className="grid gap-4 lg:grid-cols-2">
          <Chart
            title={t("chartSentByDepartment")}
            rows={data!.byDepartment}
            metric="sent"
            emptyLabel={t("noDepartmentData")}
          />
          <Chart
            title={t("chartBookedByDepartment")}
            rows={data!.byDepartment}
            metric="percent"
            emptyLabel={t("noDepartmentData")}
          />
          <Chart
            title={t("chartSentByPackage")}
            rows={data!.byPackage}
            metric="sent"
            emptyLabel={t("noPackageData")}
          />
          <Chart
            title={t("chartBookedByPackage")}
            rows={data!.byPackage}
            metric="percent"
            emptyLabel={t("noPackageData")}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Horizontal bars, drawn with plain elements.
 *
 * RTL matters here: the track fills from the visual right, which is what a
 * `flex-row` bar does naturally under `dir="rtl"` — no mirroring needed.
 */
function Chart({
  title,
  rows,
  metric,
  emptyLabel,
}: {
  title: string;
  rows: BreakdownRow[];
  metric: "sent" | "percent";
  emptyLabel: string;
}) {
  const max = metric === "percent" ? 100 : Math.max(...rows.map((r) => r.sent), 1);

  return (
    <section className="rounded-[14px] border border-border bg-white p-5">
      <h2 className="text-[16px] font-medium text-foreground">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-4 text-[14px] text-muted-foreground">{emptyLabel}</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-3">
          {rows.map((row) => {
            const value = metric === "percent" ? row.bookedPercent : row.sent;
            return (
              <li key={row.key} className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-3 text-[14px]">
                  <span className="min-w-0 truncate text-foreground">{row.key}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {metric === "percent" ? `${value}% (${row.booked}/${row.sent})` : value}
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${Math.round((value / max) * 100)}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
