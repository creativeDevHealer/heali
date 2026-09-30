"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/ui/form-field";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { fetchFinanceOverview, saveFinanceSettings } from "./actions";
import { PackageCancellationFeeSetting } from "./package-fee-setting";

const iso = (d: Date) => d.toISOString().slice(0, 10);

function presetRange(preset: "month" | "lastMonth" | "year"): { from: string; to: string } {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  if (preset === "lastMonth") {
    return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
  }
  if (preset === "year") return { from: `${y}-01-01`, to: `${y}-12-31` };
  return { from: iso(new Date(Date.UTC(y, m, 1))), to: iso(new Date(Date.UTC(y, m + 1, 0))) };
}

/** The financial dashboard — admin requirements, 2026-09 (section 3). */
export default function AdminFinancePage() {
  const t = useTranslations("adminPanel.finance");
  const tc = useTranslations("common");
  const locale = useLocale();
  const numberLocale = locale === "he" ? "he-IL" : "en-GB";
  const queryClient = useQueryClient();
  const money = (n: number) => `₪${n.toLocaleString(numberLocale, { maximumFractionDigits: 2 })}`;
  const monthLabel = (ym: string) =>
    new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(numberLocale, { month: "long", year: "numeric", timeZone: "UTC" });

  const [range, setRange] = useState(() => presetRange("month"));
  const [termsInput, setTermsInput] = useState("");
  const [termsOverride, setTermsOverride] = useState<number | null>(null);
  const [draft, setDraft] = useState<Record<string, string> | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin-finance", range.from, range.to, termsOverride],
    queryFn: () => fetchFinanceOverview({ ...range, termsDaysOverride: termsOverride }),
  });

  const { mutate: saveSettings, isPending: isSaving } = useMutation({
    mutationFn: () =>
      saveFinanceSettings({
        commissionPercent: Number(draft!.commission),
        vatPercent: Number(draft!.vat),
        packageSessionPayout: Number(draft!.packagePayout),
        payoutTermsDays: Number(draft!.terms),
      }),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("settingsSaved"));
        setDraft(null);
        queryClient.invalidateQueries({ queryKey: ["admin-finance"] });
      } else toast.error(result.error ?? tc("error"));
    },
  });

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] md:text-[36px] font-bold text-black">{t("title")}</h1>
          <p className="text-[14px] text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex items-center gap-4 text-[14px]">
          <Link href="/admin/payouts" className="text-primary hover:underline">
            {t("toPayouts")}
          </Link>
          {/* Traffic and behaviour — the Google Analytics dashboard in the panel. */}
          <Link href="/admin/web-analytics" className="text-primary hover:underline">
            {t("openGoogleAnalytics")}
          </Link>
        </div>
      </div>

      {/* Date range — drives revenue and the rankings */}
      <div className="mb-6 flex flex-wrap items-end gap-3 rounded-[12px] border border-border bg-white p-4">
        <FormField label={t("from")} htmlFor="finFrom">
          <Input id="finFrom" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
        </FormField>
        <FormField label={t("to")} htmlFor="finTo">
          <Input id="finTo" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        </FormField>
        {(["month", "lastMonth", "year"] as const).map((preset) => (
          <Button key={preset} variant="secondary" className="bg-[#f4f7f7]" onClick={() => setRange(presetRange(preset))}>
            {t(`preset.${preset}`)}
          </Button>
        ))}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-20"><Spinner /></div>
      ) : isError || !data ? (
        <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3">
          <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
          <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {/* Headline numbers */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <Stat label={t("revenueTotal")} value={money(data.revenue.total)} tone="primary" />
            <Stat label={t("therapistCost")} value={money(data.revenue.therapistCost)} />
            <Stat label={t("net")} value={money(data.revenue.net)} />
            <Stat label={t("treatmentsThisMonth")} value={String(data.thisMonth.treatments)} />
            <Stat
              label={t("payoutsDueThisMonth")}
              value={money(data.thisMonth.payoutsDue)}
              hint={
                data.thisMonth.overdue > 0
                  ? t("overdueHint", { amount: money(data.thisMonth.overdue) })
                  : t("sessionsCount", { count: data.thisMonth.payoutsDueSessions })
              }
              tone={data.thisMonth.overdue > 0 ? "warn" : undefined}
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Revenue breakdown */}
            <Card title={t("revenueTitle")}>
              <Row label={t("revenueBookings")} value={money(data.revenue.bookings)} />
              <Row label={t("revenuePackages")} value={money(data.revenue.packages)} />
              <Row label={t("revenueBusiness")} value={money(data.revenue.business)} />
              <Row label={t("revenueTotal")} value={money(data.revenue.total)} strong />
              <Row label={t("therapistCost")} value={`−${money(data.revenue.therapistCost)}`} />
              <Row label={t("net")} value={money(data.revenue.net)} strong />
              <p className="mt-3 text-[12px] text-muted-foreground">{t("revenueNote")}</p>
            </Card>

            {/* Projected payouts by due month */}
            <Card title={t("projectionsTitle")}>
              <div className="mb-3 flex flex-wrap items-end gap-2">
                <FormField label={t("termsWhatIf")} htmlFor="finTerms">
                  <Input
                    id="finTerms"
                    type="number"
                    min={0}
                    className="w-[120px]"
                    placeholder={String(data.settings.payoutTermsDays)}
                    value={termsInput}
                    onChange={(e) => setTermsInput(e.target.value)}
                  />
                </FormField>
                <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => setTermsOverride(termsInput ? Number(termsInput) : null)}>
                  {t("apply")}
                </Button>
                <span className="pb-2 text-[13px] text-muted-foreground">
                  {t("termsShown", { days: data.projectionTermsDays })}
                </span>
              </div>
              {data.projections.length === 0 ? (
                <p className="py-6 text-center text-[14px] text-muted-foreground">{t("noProjections")}</p>
              ) : (
                <table className="w-full text-[14px]">
                  <thead>
                    <tr className="border-b border-border text-[13px] text-muted-foreground">
                      <th className="py-2 text-start font-medium">{t("colDueMonth")}</th>
                      <th className="py-2 text-start font-medium">{t("colOwed")}</th>
                      <th className="py-2 text-start font-medium">{t("colExpected")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.projections.map((p) => (
                      <tr key={p.dueMonth} className="border-b border-border/50 last:border-0">
                        <td className="py-2 text-black">{monthLabel(p.dueMonth)}</td>
                        <td className="py-2 tabular-nums text-black">
                          {money(p.owed)} <span className="text-muted-foreground">({p.owedSessions})</span>
                        </td>
                        <td className="py-2 tabular-nums text-muted-foreground">
                          {money(p.expected)} ({p.expectedSessions})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="mt-3 text-[12px] text-muted-foreground">{t("projectionsNote")}</p>
            </Card>
          </div>

          {/* Operational metrics */}
          <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
            <Card title={t("citiesTherapists")}>
              <CountList items={data.citiesByTherapists.map((c) => ({ label: c.city, count: c.count }))} empty={t("none")} />
            </Card>
            <Card title={t("citiesBookings")}>
              <CountList items={data.citiesByBookings.map((c) => ({ label: c.city, count: c.count }))} empty={t("none")} />
            </Card>
            <Card title={t("treatmentTypes")}>
              <Row label={t("domainsCount")} value={String(data.treatmentTypes.domains)} strong />
              <Row label={t("specialtiesCount")} value={String(data.treatmentTypes.specialties)} />
            </Card>
            <Card title={t("topTherapists")}>
              <CountList items={data.topTherapists.map((p) => ({ label: p.name, count: p.bookings }))} empty={t("none")} />
            </Card>
            <Card title={t("leastTherapists")}>
              <CountList items={data.leastTherapists.map((p) => ({ label: p.name, count: p.bookings }))} empty={t("none")} />
            </Card>
            <Card title={t("topTreatments")}>
              <CountList items={data.topTreatments.map((d) => ({ label: d.name, count: d.bookings }))} empty={t("none")} />
            </Card>
          </div>

          {/* Payout rules */}
          <Card title={t("settingsTitle")}>
            {draft ? (
              <div className="flex flex-wrap items-end gap-3">
                <FormField label={t("settingCommission")} htmlFor="finCommission">
                  <Input id="finCommission" type="number" min={0} max={100} className="w-[140px]" value={draft.commission} onChange={(e) => setDraft({ ...draft, commission: e.target.value })} />
                </FormField>
                <FormField label={t("settingVat")} htmlFor="finVat">
                  <Input id="finVat" type="number" min={0} max={100} className="w-[140px]" value={draft.vat} onChange={(e) => setDraft({ ...draft, vat: e.target.value })} />
                </FormField>
                <FormField label={t("settingPackagePayout")} htmlFor="finPkg">
                  <Input id="finPkg" type="number" min={0} className="w-[140px]" value={draft.packagePayout} onChange={(e) => setDraft({ ...draft, packagePayout: e.target.value })} />
                </FormField>
                <FormField label={t("settingTerms")} htmlFor="finTermsSetting">
                  <Input id="finTermsSetting" type="number" min={0} className="w-[140px]" value={draft.terms} onChange={(e) => setDraft({ ...draft, terms: e.target.value })} />
                </FormField>
                <Button disabled={isSaving} onClick={() => saveSettings()}>
                  {isSaving ? <Spinner size="sm" className="border-white/30 border-t-white" /> : tc("save")}
                </Button>
                <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => setDraft(null)}>{tc("cancel")}</Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-8 gap-y-2 text-[14px]">
                <span>{t("settingCommission")}: <strong>{t("commissionValue", { percent: data.settings.commissionPercent })}</strong></span>
                <span>{t("settingVat")}: <strong>{data.settings.vatPercent}%</strong></span>
                <span>
                  {t("settingPackagePayout")}:{" "}
                  <strong>{t("packagePayoutValue", { amount: money(data.settings.packageSessionPayout) })}</strong>
                </span>
                <span>{t("settingTerms")}: <strong>{data.settings.payoutTermsDays}</strong></span>
                <Button
                  variant="secondary"
                  className="bg-[#f4f7f7]"
                  onClick={() =>
                    setDraft({
                      commission: String(data.settings.commissionPercent),
                      vat: String(data.settings.vatPercent),
                      packagePayout: String(data.settings.packageSessionPayout),
                      terms: String(data.settings.payoutTermsDays),
                    })
                  }
                >
                  {tc("edit")}
                </Button>
              </div>
            )}
            <p className="mt-3 text-[12px] text-muted-foreground">{t("settingsNote")}</p>
          </Card>

          {/* Terms §9.5 — deducted from package refunds. */}
          <PackageCancellationFeeSetting />
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "primary" | "warn" }) {
  return (
    <div className="rounded-[12px] border border-border bg-white p-4">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className={cn("text-[24px] font-bold tabular-nums", tone === "primary" ? "text-primary" : tone === "warn" ? "text-[#9A6700]" : "text-black")}>
        {value}
      </p>
      {hint && <p className="text-[12px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[12px] border border-border bg-white p-5">
      <h2 className="mb-3 text-[17px] font-semibold text-black">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between border-b border-border/50 py-1.5 text-[14px] last:border-0", strong && "font-semibold text-black")}>
      <span className={strong ? "text-black" : "text-muted-foreground"}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function CountList({ items, empty }: { items: { label: string; count: number }[]; empty: string }) {
  if (items.length === 0) return <p className="text-[14px] text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col">
      {items.slice(0, 10).map((item, i) => (
        <li key={`${item.label}-${i}`} className="flex items-center justify-between border-b border-border/50 py-1.5 text-[14px] last:border-0">
          <span className="truncate text-black">{item.label}</span>
          <span className="shrink-0 tabular-nums text-muted-foreground">{item.count}</span>
        </li>
      ))}
    </ul>
  );
}
