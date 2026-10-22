import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import { BarChart3, CalendarClock, Gift, Home, UserCog, Users, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import healiLogo from "@/public/images/brand/heali-logo.png";

/**
 * A drawn replica of the organisation dashboard for the landing page — client
 * notes 2026-10-19 ask to show the real business system, Benepass-style, and
 * 2026-10-20 that it shows only what the system really does.
 *
 * So every block is lifted from a real screen and labelled with that screen's
 * own strings:
 *   - sidebar and "send gift"      → dashboard layout (business.dashboard.nav)
 *   - the three figures            → dashboard home (business.dashboard.home)
 *   - gifts sent per department    → reports (business.reports)
 *   - the plan line and its status → Heali Monthly plans (business.retainer)
 *   - name and department          → employee list (business.employees)
 * A rename on any of those screens shows up here by itself. The figures and
 * names are an example. It is a picture: hidden from assistive tech behind a
 * single label, and not interactive.
 */

const NAV = [
  { key: "home", Icon: Home },
  { key: "employees", Icon: Users },
  { key: "reports", Icon: BarChart3 },
  { key: "budget", Icon: Wallet },
  { key: "retainer", Icon: CalendarClock },
  { key: "team", Icon: UserCog },
] as const;

const STATS = [
  { key: "statEmployeesAdded", value: 48 },
  { key: "statGiftsSent", value: 32 },
  { key: "statEmployeesBooked", value: 29 },
] as const;

/** Gifts sent per department, as the reports chart counts them. */
const DEPARTMENTS = [
  { key: "rnd", value: 12 },
  { key: "sales", value: 9 },
  { key: "marketing", value: 7 },
  { key: "operations", value: 4 },
] as const;

const PLAN = { members: 36, amount: 500 };

const EMPLOYEES = [
  { key: "first", department: "rnd" },
  { key: "second", department: "sales" },
  { key: "third", department: "marketing" },
] as const;

export async function DashboardPreview({ className }: { className?: string }) {
  const t = await getTranslations("business.landing");
  const tDash = await getTranslations("business.dashboard");
  const tReports = await getTranslations("business.reports");
  const tRetainer = await getTranslations("business.retainer");
  const tEmployees = await getTranslations("business.employees");
  const locale = await getLocale();
  const number = new Intl.NumberFormat(locale === "en" ? "en-GB" : "he-IL");
  const peak = Math.max(...DEPARTMENTS.map((d) => d.value));

  return (
    <div
      role="img"
      aria-label={t("built.previewLabel")}
      className={cn(
        "pointer-events-none select-none overflow-hidden rounded-[20px] border border-black/5 bg-white shadow-[0_30px_80px_-30px_rgba(16,36,36,0.35)]",
        className
      )}
    >
      <div aria-hidden className="flex min-h-[380px]">
        {/* Sidebar — first in DOM, so it sits on the right in Hebrew like the real one. */}
        <aside className="hidden w-[150px] shrink-0 flex-col gap-1 border-e border-border bg-[#fbfbfa] p-3 sm:flex">
          <Image src={healiLogo} alt="" className="mb-3 h-7 w-auto self-start" sizes="80px" />
          <span className="mb-2 flex h-8 items-center justify-center gap-1.5 rounded-[8px] bg-accent px-1 text-center text-[11px] font-medium leading-tight text-[#102424]">
            <Gift className="size-3.5 shrink-0" />
            {tDash("sendGift")}
          </span>
          {NAV.map(({ key, Icon }, i) => (
            <span
              key={key}
              className={cn(
                "flex items-center gap-2 rounded-[8px] px-2 py-1.5 text-[11px]",
                i === 0 ? "bg-primary/10 font-medium text-primary" : "text-[#666]"
              )}
            >
              <Icon className="size-3.5 shrink-0" />
              <span className="truncate">{tDash(`nav.${key}`)}</span>
            </span>
          ))}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
          <p className="text-[14px] font-medium text-foreground">{t("preview.greeting")}</p>

          <div className="grid grid-cols-3 gap-2">
            {STATS.map(({ key, value }) => (
              <div key={key} className="rounded-[10px] bg-[#f4f7f7] p-2.5">
                <p className="text-[18px] font-semibold tabular-nums text-foreground">{value}</p>
                <p className="mt-0.5 line-clamp-2 text-[10px] leading-tight text-[#666]">
                  {tDash(`home.${key}`)}
                </p>
              </div>
            ))}
          </div>

          <div className="grid flex-1 gap-3 md:grid-cols-[1.25fr_1fr]">
            {/* Reports — gifts sent by department. Bars grow from the reading start. */}
            <div className="flex flex-col gap-2.5 rounded-[12px] border border-border p-3">
              <p className="text-[11px] font-medium text-foreground">{tReports("chartSentByDepartment")}</p>
              {DEPARTMENTS.map(({ key, value }) => (
                <div key={key} className="flex flex-col gap-1">
                  <div className="flex items-baseline justify-between gap-2 text-[10px]">
                    <span className="text-foreground">{t(`preview.departments.${key}`)}</span>
                    <span className="tabular-nums text-[#888]">{value}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#eef2f2]">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.round((value / peak) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-col gap-3">
              {/* Heali Monthly — one plan row as the plans page lists it. */}
              <div className="rounded-[12px] bg-primary p-3 text-white">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-medium" dir="auto">
                    {t("preview.planName")}
                  </p>
                  <span className="rounded-full bg-white/15 px-1.5 py-0.5 text-[9px]">
                    {tRetainer("status.active")}
                  </span>
                </div>
                <p className="mt-1.5 text-[10px] leading-relaxed text-white/80">
                  {tRetainer("planMeta", {
                    count: PLAN.members,
                    amount: number.format(PLAN.amount),
                    monthly: number.format(PLAN.members * PLAN.amount),
                  })}
                </p>
              </div>

              {/* Employee list — name and department, as the roster shows them. */}
              <div className="flex flex-col rounded-[12px] border border-border p-3">
                <div className="mb-1 flex justify-between gap-2 text-[9px] text-[#999]">
                  <span>{tEmployees("fullName")}</span>
                  <span>{tEmployees("department")}</span>
                </div>
                {EMPLOYEES.map(({ key, department }) => {
                  const name = t(`preview.sample.${key}`);
                  return (
                    <div key={key} className="flex items-center gap-2 border-t border-border/60 py-1.5">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent/30 text-[9px] font-medium text-primary">
                        {name.charAt(0)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[10px] text-foreground">{name}</span>
                      <span className="shrink-0 rounded-full bg-[#f4f7f7] px-1.5 py-0.5 text-[9px] text-[#666]">
                        {t(`preview.departments.${department}`)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
