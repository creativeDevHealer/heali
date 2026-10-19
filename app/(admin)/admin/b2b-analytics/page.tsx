"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { fetchB2bAnalytics, type DistributionRow } from "./actions";

export default function B2bAnalyticsPage() {
  const t = useTranslations("admin.b2bAnalytics");
  const locale = useLocale();
  const { data, isLoading } = useQuery({
    queryKey: ["admin-b2b-analytics"],
    queryFn: fetchB2bAnalytics,
  });

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <Spinner />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-[12px] border border-border bg-white py-12 text-center text-muted-foreground">
        {t("noPermission")}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-[28px] font-bold text-black md:text-[36px]">{t("title")}</h1>
        <p className="mt-1 text-[14px] text-muted-foreground">
          {t("subtitle")} {t("registeredOrgs", { count: data.totalOrgs })}
        </p>
      </div>

      {/* Client notes 2026-10-19 — the five measured B2B steps */}
      <Section title={t("conversionsTitle")}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {data.conversions.map((step) => (
            <div key={step.key} className="rounded-[12px] bg-[#f4f7f7] p-4">
              <p className="text-[26px] font-semibold tabular-nums text-black">{step.total}</p>
              <p className="mt-1 text-[13px] text-foreground">{t(`conversion.${step.key}`)}</p>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                {t("conversionLast30", { count: step.last30 })}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-[13px] text-muted-foreground">{t("conversionsNote")}</p>
      </Section>

      <Section title={t("meetingRequestsTitle")}>
        {data.meetingRequests.length === 0 ? (
          <p className="text-[14px] text-muted-foreground">{t("noMeetingRequests")}</p>
        ) : (
          <ul className="flex flex-col">
            {data.meetingRequests.map((request) => (
              <li
                key={request.id}
                className="flex flex-col gap-1 border-b border-border/50 py-3 text-[14px] last:border-0"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="font-medium text-foreground">
                    {request.fullName} · {request.companyName}
                  </span>
                  <span className="text-[13px] text-muted-foreground">
                    {new Date(request.createdAt).toLocaleString(locale === "en" ? "en-GB" : "he-IL", {
                      timeZone: "Asia/Jerusalem",
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                  <a href={`mailto:${request.email}`} dir="ltr" className="text-primary hover:underline">
                    {request.email}
                  </a>
                  <a href={`tel:${request.phone}`} dir="ltr" className="text-primary hover:underline">
                    {request.phone}
                  </a>
                  <span>{t("teamSizeLabel", { size: request.teamSize })}</span>
                </div>
                {request.message && (
                  <p className="whitespace-pre-line break-words text-foreground">{request.message}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* #100 — the funnel from registration onward */}
      <Section title={t("funnelTitle")}>
        <ol className="flex flex-col gap-3">
          {data.funnel.map((step) => (
            <li key={step.label} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-3 text-[14px]">
                <span className="text-foreground">{step.label}</span>
                <span className="tabular-nums text-muted-foreground">
                  {step.count}
                  {step.conversion !== null &&
                    ` · ${t("fromPreviousStep", { percent: step.conversion })}`}
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{
                    width: `${
                      data.funnel[0].count === 0
                        ? 0
                        : Math.round((step.count / data.funnel[0].count) * 100)
                    }%`,
                  }}
                />
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-[13px] text-muted-foreground">{t("funnelNote")}</p>
      </Section>

      {/* #101–#105, #108 — activation and engagement */}
      <Section title={t("engagementTitle")}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Stat
            value={data.medianDaysToFirstGift === null ? "—" : `${data.medianDaysToFirstGift}`}
            label={t("statMedianDaysToFirstGift")}
          />
          <Stat value={`${data.percentOrgsThatSent}%`} label={t("statOrgsThatSent")} />
          <Stat value={`${data.percentOrgsWithRoster}%`} label={t("statOrgsWithRoster")} />
          <Stat value={String(data.sendsPerOrgPerMonth)} label={t("statSendsPerOrgPerMonth")} />
          <Stat value={String(data.avgEmployeesPerSend)} label={t("statAvgEmployeesPerSend")} />
          <Stat value={`${data.percentScheduled}%`} label={t("statPercentScheduled")} />
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Stat value={String(data.activeOrgs.d30)} label={t("statActiveOrgs30")} muted />
          <Stat value={String(data.activeOrgs.d60)} label={t("statActiveOrgs60")} muted />
          <Stat value={String(data.activeOrgs.d90)} label={t("statActiveOrgs90")} muted />
        </div>
      </Section>

      {/* #109, #110 */}
      <Section title={t("preferencesTitle")}>
        <div className="grid gap-6 lg:grid-cols-2">
          <Distribution
            title={t("popularPackages")}
            rows={data.byPackage}
            emptyLabel={t("noData")}
          />
          <Distribution
            title={t("chosenAmounts")}
            rows={data.byAmount}
            emptyLabel={t("noData")}
          />
        </div>
      </Section>

      {/* #112–#114 */}
      <Section title={t("retainerTitle")}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Stat
            value={`${data.percentOrgsWithActiveRetainer}%`}
            label={t("statOrgsWithActivePlan")}
          />
          <Stat value={`₪${data.retainerMrr}`} label={t("statMrr")} />
          <Stat value={`${data.retainerChurnPercent}%`} label={t("statPlanChurn")} />
        </div>
      </Section>

      {/* #115–#117 */}
      <Section title={t("employeeSideTitle")}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Stat value={`${data.redemptionRate}%`} label={t("statRedemptionRate")} />
          <Stat
            value={data.medianDaysToFirstBooking === null ? "—" : `${data.medianDaysToFirstBooking}`}
            label={t("statMedianDaysToFirstBooking")}
          />
          <Stat
            value={`${data.newVsExisting.newUsers} / ${data.newVsExisting.existingUsers}`}
            label={t("statNewVsExistingUsers")}
          />
        </div>
      </Section>

      {/* #118 */}
      <Section title={t("topOrgsTitle")}>
        {data.topOrgs.length === 0 ? (
          <p className="text-[14px] text-muted-foreground">{t("noSpendYet")}</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {data.topOrgs.map((org) => (
              <li
                key={org.orgName}
                className="flex items-center justify-between border-b border-border/50 py-2 text-[15px] last:border-0"
              >
                <span className="text-foreground">{org.orgName}</span>
                <span className="font-medium tabular-nums text-black">₪{org.total}</span>
              </li>
            ))}
          </ol>
        )}
      </Section>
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

function Stat({ value, label, muted }: { value: string; label: string; muted?: boolean }) {
  return (
    <div className={cn("rounded-[12px] p-4", muted ? "bg-[#fafafa]" : "bg-[#f4f7f7]")}>
      <p className="text-[26px] font-semibold tabular-nums text-black">{value}</p>
      <p className="mt-1 text-[13px] text-muted-foreground">{label}</p>
    </div>
  );
}

function Distribution({
  title,
  rows,
  emptyLabel,
}: {
  title: string;
  rows: DistributionRow[];
  emptyLabel: string;
}) {
  return (
    <div>
      <h3 className="mb-3 text-[15px] font-medium text-foreground">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-[14px] text-muted-foreground">{emptyLabel}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {rows.map((row) => (
            <li key={row.key} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-3 text-[14px]">
                <span className="min-w-0 truncate text-foreground">{row.key}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {row.count} · {row.percent}%
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${row.percent}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
