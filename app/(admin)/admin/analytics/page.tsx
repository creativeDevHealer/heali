"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import {
  fetchAdminAnalytics,
  type AnalyticsFilters,
  type FunnelStep,
  type TherapistRow,
  type TrendPoint,
  type VisitPoint,
} from "./actions";
import { TherapistDetailDialog } from "./therapist-detail-dialog";

function isoOf(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
}

/** T81 — the shortcut ranges, plus the default of the current month. */
const SHORTCUTS = [
  { key: "week", labelKey: "rangeWeek" },
  { key: "month", labelKey: "rangeMonth" },
  { key: "quarter", labelKey: "rangeQuarter" },
  { key: "year", labelKey: "rangeYear" },
] as const;

function rangeFor(key: (typeof SHORTCUTS)[number]["key"]) {
  const today = new Date();
  const to = isoOf(today);
  if (key === "week") {
    const from = new Date(today);
    // Israeli week starts on Sunday, which is getDay() === 0.
    from.setDate(from.getDate() - from.getDay());
    return { from: isoOf(from), to };
  }
  if (key === "month") {
    return { from: isoOf(new Date(today.getFullYear(), today.getMonth(), 1)), to };
  }
  if (key === "quarter") {
    return { from: isoOf(new Date(today.getFullYear(), today.getMonth() - 2, 1)), to };
  }
  return { from: isoOf(new Date(today.getFullYear(), 0, 1)), to };
}

type SortKey = "completed" | "cancellationRate" | "averageRating" | "revenue" | "lastActive";

export default function AdminAnalyticsPage() {
  const t = useTranslations("admin.analytics");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const intlLocale = locale === "he" ? "he-IL" : "en-GB";
  const [shortcut, setShortcut] = useState<(typeof SHORTCUTS)[number]["key"] | null>("month");
  const [range, setRange] = useState(() => rangeFor("month"));
  const [domainId, setDomainId] = useState("");
  const [specialtyId, setSpecialtyId] = useState("");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("revenue");
  const [detailId, setDetailId] = useState<string | null>(null);

  const filters: AnalyticsFilters = {
    ...range,
    domainId: domainId || undefined,
    specialtyId: specialtyId || undefined,
  };

  const { data, isLoading } = useQuery({
    queryKey: ["admin-analytics", range.from, range.to, domainId, specialtyId],
    queryFn: () => fetchAdminAnalytics(filters),
  });

  // Specialties belong to a treatment type, so narrowing the type narrows these.
  const specialtyOptions = useMemo(() => {
    const all = data?.filterOptions.specialties ?? [];
    return domainId ? all.filter((s) => s.domainId === domainId) : all;
  }, [data, domainId]);

  const therapists = useMemo(() => {
    const rows = [...(data?.therapists ?? [])];
    rows.sort((a, b) => {
      if (sortKey === "lastActive") return (b.lastActive ?? "").localeCompare(a.lastActive ?? "");
      return (b[sortKey] as number) - (a[sortKey] as number);
    });
    return rows;
  }, [data, sortKey]);

  // T81 — searching a name opens that therapist rather than filtering the table.
  const searchMatch = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    // Not named `t` — that would shadow the translator in scope.
    return therapists.find((row) => row.name.toLowerCase().includes(q)) ?? null;
  }, [therapists, search]);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-[28px] font-bold text-black md:text-[36px]">{t("title")}</h1>
        <p className="mt-1 text-[14px] text-muted-foreground">{t("subtitle")}</p>
      </div>

      {/* T81 — global filters */}
      <section className="flex flex-col gap-4 rounded-[14px] border border-border bg-white p-5">
        <div className="flex flex-wrap gap-2">
          {SHORTCUTS.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => {
                setShortcut(s.key);
                setRange(rangeFor(s.key));
              }}
              aria-pressed={shortcut === s.key}
              className={cn(
                "rounded-full border px-4 py-1.5 text-[14px] transition-colors",
                shortcut === s.key
                  ? "border-primary bg-primary text-white"
                  : "border-border-input bg-white text-foreground hover:border-primary/40"
              )}
            >
              {t(s.labelKey)}
            </button>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1.5 text-[14px] text-foreground">
            {t("dateFrom")}
            <Input
              type="date"
              value={range.from}
              max={range.to}
              onChange={(e) => {
                setShortcut(null);
                setRange((r) => ({ ...r, from: e.target.value }));
              }}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-[14px] text-foreground">
            {t("dateTo")}
            <Input
              type="date"
              value={range.to}
              min={range.from}
              onChange={(e) => {
                setShortcut(null);
                setRange((r) => ({ ...r, to: e.target.value }));
              }}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-[14px] text-foreground">
            {t("treatmentDomain")}
            <select
              value={domainId}
              onChange={(e) => {
                setDomainId(e.target.value);
                setSpecialtyId("");
              }}
              className="h-12 rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
            >
              <option value="">{tCommon("all")}</option>
              {(data?.filterOptions.domains ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-[14px] text-foreground">
            {t("specialty")}
            <select
              value={specialtyId}
              onChange={(e) => setSpecialtyId(e.target.value)}
              className="h-12 rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
            >
              <option value="">{tCommon("all")}</option>
              {specialtyOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {isLoading || !data ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : (
        <>
          {/* T81 — headline metrics */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat value={`₪${data.gmv.toLocaleString(intlLocale)}`} label={t("statGmv")} />
            <Stat value={String(data.activeTherapists)} label={t("statActiveTherapists")} />
            <Stat value={String(data.activePatients)} label={t("statActivePatients")} />
            <Stat value={`${data.cancellationRate}%`} label={t("statCancellationRate")} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Funnel title={t("therapistFunnel")} steps={data.therapistFunnel} />
            <Funnel title={t("patientFunnel")} steps={data.patientFunnel} />
          </div>

          {/* T81 — monthly trends, not just the current number */}
          <Section title={t("monthlyTrends")}>
            {data.trends.length === 0 ? (
              <p className="text-[14px] text-muted-foreground">{t("noDataInRange")}</p>
            ) : (
              <div className="grid gap-6 lg:grid-cols-2">
                <Trend title="GMV" rows={data.trends} pick={(row) => row.gmv} prefix="₪" />
                <Trend
                  title={t("trendBookings")}
                  rows={data.trends}
                  pick={(row) => row.bookings}
                />
                <Trend
                  title={t("trendNewTherapists")}
                  rows={data.trends}
                  pick={(row) => row.newPractitioners}
                />
                <Trend
                  title={t("trendCancellationRate")}
                  rows={data.trends}
                  pick={(row) => row.cancellationRate}
                  suffix="%"
                />
              </div>
            )}
          </Section>

          {/* T81 — unique daily visitors, therapists vs patients. Site traffic
              is not tied to a treatment type, so this responds to the date
              range only, not to the domain/specialty filters. */}
          <Section title={t("dailyVisits")}>
            <DailyVisits rows={data.dailyVisits} />
          </Section>

          {/* T81 — therapist table with drill-down */}
          <Section title={t("therapists")}>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <div className="relative min-w-[240px] max-w-[360px] flex-1">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("searchPlaceholder")}
                  className="ps-9"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && searchMatch) setDetailId(searchMatch.practitionerId);
                  }}
                />
              </div>
              {searchMatch && (
                <button
                  type="button"
                  onClick={() => setDetailId(searchMatch.practitionerId)}
                  className="text-[14px] text-primary hover:underline"
                >
                  {t("openTherapist", { name: searchMatch.name })}
                </button>
              )}
              <select
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                aria-label={t("sortAriaLabel")}
                className="ms-auto h-12 rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
              >
                <option value="revenue">{t("sortByRevenue")}</option>
                <option value="completed">{t("sortBySessions")}</option>
                <option value="cancellationRate">{t("sortByCancellations")}</option>
                <option value="averageRating">{t("sortByRating")}</option>
                <option value="lastActive">{t("sortByLastActive")}</option>
              </select>
            </div>

            {therapists.length === 0 ? (
              <p className="text-[14px] text-muted-foreground">{t("noActivityInRange")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-[14px]">
                  <thead>
                    <tr className="border-b border-border text-[13px] text-muted-foreground">
                      <th className="px-3 py-2 text-start font-medium">{t("colName")}</th>
                      <th className="px-3 py-2 text-start font-medium">{t("colCompleted")}</th>
                      <th className="px-3 py-2 text-start font-medium">
                        {t("colCancellationRate")}
                      </th>
                      <th className="px-3 py-2 text-start font-medium">{t("colRating")}</th>
                      <th className="px-3 py-2 text-start font-medium">{t("colRevenue")}</th>
                      <th className="px-3 py-2 text-start font-medium">{t("colLastActive")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {therapists.map((row: TherapistRow) => (
                      <tr
                        key={row.practitionerId}
                        onClick={() => setDetailId(row.practitionerId)}
                        className="cursor-pointer border-b border-border/50 last:border-0 hover:bg-[#fafafa]"
                      >
                        <td className="px-3 py-2 font-medium text-black">{row.name}</td>
                        <td className="px-3 py-2 tabular-nums text-foreground">{row.completed}</td>
                        <td className="px-3 py-2 tabular-nums text-foreground">
                          {row.cancellationRate}%
                        </td>
                        <td className="px-3 py-2 tabular-nums text-foreground">
                          {row.averageRating ? row.averageRating.toFixed(1) : "—"}
                        </td>
                        <td className="px-3 py-2 tabular-nums text-foreground">₪{row.revenue}</td>
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">
                          {row.lastActive
                            ? new Date(row.lastActive).toLocaleDateString(intlLocale)
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          {/* T81 — cohort retention */}
          <Section title={t("retentionTitle")}>
            {data.cohorts.length === 0 ? (
              <p className="text-[14px] text-muted-foreground">{t("noRegistrationData")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-[14px]">
                  <thead>
                    <tr className="border-b border-border text-[13px] text-muted-foreground">
                      <th className="px-3 py-2 text-start font-medium">{t("colCohort")}</th>
                      <th className="px-3 py-2 text-start font-medium">{t("colCohortSize")}</th>
                      {[t("colMonthZero"), "1", "2", "3", "4", "5"].map((h) => (
                        <th key={h} className="px-3 py-2 text-start font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.cohorts.map((row) => (
                      <tr key={row.cohort} className="border-b border-border/50 last:border-0">
                        <td className="px-3 py-2 tabular-nums text-black">{row.cohort}</td>
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">
                          {row.size}
                        </td>
                        {row.retention.map((value, i) => (
                          <td key={i} className="px-3 py-2">
                            <span
                              className="block rounded-[6px] px-2 py-1 text-center tabular-nums text-black"
                              // Opacity carries the magnitude, so the shape of
                              // the decay is readable without reading numbers.
                              style={{
                                backgroundColor: `rgba(125, 228, 168, ${Math.min(value / 100, 1)})`,
                              }}
                            >
                              {value}%
                            </span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <p className="text-[13px] text-muted-foreground">{t("visitsNote")}</p>
        </>
      )}

      {detailId && (
        <TherapistDetailDialog practitionerId={detailId} onClose={() => setDetailId(null)} />
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[14px] border border-border bg-white p-5">
      <h2 className="mb-4 text-[18px] font-medium text-black">{title}</h2>
      {children}
    </section>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-[14px] border border-border bg-white p-5">
      <p className="text-[28px] font-semibold tabular-nums text-black">{value}</p>
      <p className="mt-1 text-[13px] text-muted-foreground">{label}</p>
    </div>
  );
}

function Funnel({ title, steps }: { title: string; steps: FunnelStep[] }) {
  const t = useTranslations("admin.analytics");
  const top = steps[0]?.count ?? 0;
  return (
    <Section title={title}>
      {steps.length === 0 ? (
        <p className="text-[14px] text-muted-foreground">{t("noData")}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {steps.map((step) => (
            <li key={step.label} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-3 text-[14px]">
                <span className="text-foreground">{step.label}</span>
                <span className="tabular-nums text-muted-foreground">
                  {step.count}
                  {step.conversion !== null && ` · ${step.conversion}%`}
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${top === 0 ? 0 : Math.round((step.count / top) * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

/** A bar per month. Bars grow from the bottom, so the axis reads normally in RTL. */
function Trend({
  title,
  rows,
  pick,
  prefix = "",
  suffix = "",
}: {
  title: string;
  rows: TrendPoint[];
  pick: (row: TrendPoint) => number;
  prefix?: string;
  suffix?: string;
}) {
  const max = Math.max(...rows.map(pick), 1);
  return (
    <div>
      <h3 className="mb-3 text-[15px] font-medium text-foreground">{title}</h3>
      <div className="flex h-[140px] items-end gap-2">
        {rows.map((row) => {
          const value = pick(row);
          return (
            <div key={row.month} className="flex min-w-0 flex-1 flex-col items-center gap-1">
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {prefix}
                {value}
                {suffix}
              </span>
              <div
                className="w-full rounded-t-[4px] bg-accent"
                style={{ height: `${Math.max(2, Math.round((value / max) * 100))}%` }}
              />
              <span className="truncate text-[11px] tabular-nums text-muted-foreground">
                {row.month.slice(5)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Unique daily visitors, stacked therapists / patients / signed-out — T81.
 *
 * One bar per day, each split into its three audiences, so the reader gets the
 * total height and the mix from the same mark. Value labels are dropped once
 * the range is longer than a month, where they would overlap into noise; the
 * tooltip on each bar keeps the exact numbers reachable.
 */
function DailyVisits({ rows }: { rows: VisitPoint[] }) {
  const t = useTranslations("admin.analytics");
  const locale = useLocale();
  const intlLocale = locale === "he" ? "he-IL" : "en-GB";

  const totalFor = (row: VisitPoint) => row.practitioners + row.patients + row.guests;
  const max = Math.max(...rows.map(totalFor), 1);
  const dense = rows.length > 31;

  if (rows.length === 0 || rows.every((row) => totalFor(row) === 0)) {
    return <p className="text-[14px] text-muted-foreground">{t("noDataInRange")}</p>;
  }

  const SERIES = [
    { key: "practitioners" as const, label: t("visitsTherapists"), className: "bg-primary" },
    { key: "patients" as const, label: t("visitsPatients"), className: "bg-accent" },
    { key: "guests" as const, label: t("visitsGuests"), className: "bg-border-input" },
  ];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-4">
        {SERIES.map((series) => (
          <span key={series.key} className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <span className={cn("size-3 rounded-[3px]", series.className)} />
            {series.label}
          </span>
        ))}
      </div>

      <div className="flex h-[160px] items-end gap-[3px]">
        {rows.map((row) => {
          const total = totalFor(row);
          const day = new Date(`${row.day}T00:00:00`).toLocaleDateString(intlLocale, {
            day: "2-digit",
            month: "2-digit",
          });
          return (
            <div key={row.day} className="flex min-w-0 flex-1 flex-col items-center gap-1">
              {!dense && (
                <span className="text-[11px] tabular-nums text-muted-foreground">{total}</span>
              )}
              {/* Stacked from the bottom up, so the column height is the day's
                  total and each band is its audience's share of it. */}
              <div
                className="flex w-full flex-col justify-end"
                style={{ height: `${Math.max(2, Math.round((total / max) * 100))}%` }}
                title={`${day} — ${SERIES.map((s) => `${s.label}: ${row[s.key]}`).join(" · ")}`}
              >
                {SERIES.map((series) =>
                  row[series.key] > 0 ? (
                    <div
                      key={series.key}
                      className={cn("w-full first:rounded-t-[4px]", series.className)}
                      style={{ height: `${Math.round((row[series.key] / total) * 100)}%` }}
                    />
                  ) : null
                )}
              </div>
              {!dense && (
                <span className="truncate text-[11px] tabular-nums text-muted-foreground">
                  {row.day.slice(8)}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {dense && (
        <div className="mt-1 flex justify-between text-[11px] tabular-nums text-muted-foreground">
          <span>{rows[0].day}</span>
          <span>{rows[rows.length - 1].day}</span>
        </div>
      )}
    </div>
  );
}
