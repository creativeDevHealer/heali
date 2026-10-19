import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import { BarChart3, CalendarClock, Gift, Home, UserCog, Users, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import healiLogo from "@/public/images/brand/heali-logo.png";

/**
 * A drawn replica of the organisation dashboard for the landing page — client
 * notes 2026-10-19 ask to show the real business system, Benepass-style.
 *
 * Built from the dashboard's own labels (business.dashboard.*) and layout, so
 * it stays truthful to the product and sharp at every width and in both
 * languages, where a screenshot would be one language and one size. The
 * figures are illustrative. It is a picture: hidden from assistive tech
 * behind a single label, and not interactive.
 */

const NAV = [
  { key: "home", Icon: Home },
  { key: "employees", Icon: Users },
  { key: "reports", Icon: BarChart3 },
  { key: "budget", Icon: Wallet },
  { key: "retainer", Icon: CalendarClock },
  { key: "team", Icon: UserCog },
] as const;

/** Redeemed treatments per month, oldest first — shape only. */
const CHART = [38, 52, 47, 66, 74, 88];

const STATS = [
  { key: "statEmployeesAdded", value: 48 },
  { key: "statGiftsSent", value: 32 },
  { key: "statEmployeesBooked", value: 29 },
] as const;

const EMPLOYEES = [
  { key: "first", booked: true },
  { key: "second", booked: false },
  { key: "third", booked: true },
] as const;

export async function DashboardPreview({ className }: { className?: string }) {
  const t = await getTranslations("business.landing");
  const tDash = await getTranslations("business.dashboard");
  const locale = await getLocale();

  const monthFormat = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "he-IL", {
    month: "short",
  });
  const now = new Date();
  const months = CHART.map((_, i) =>
    monthFormat.format(new Date(now.getFullYear(), now.getMonth() - (CHART.length - 1 - i), 1))
  );
  const peak = Math.max(...CHART);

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
          <span className="mb-2 flex h-8 items-center justify-center gap-1.5 rounded-[8px] bg-accent text-[11px] font-medium text-[#102424]">
            <Gift className="size-3.5" />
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

          <div className="grid flex-1 gap-3 md:grid-cols-[1.4fr_1fr]">
            <div className="flex flex-col rounded-[12px] border border-border p-3">
              <p className="text-[11px] font-medium text-foreground">{t("preview.chartTitle")}</p>
              <div className="mt-3 flex h-[110px] items-end gap-2">
                {CHART.map((value, i) => (
                  <div key={i} className="flex flex-1 flex-col items-center gap-1">
                    <div
                      className={cn(
                        "w-full rounded-t-[5px]",
                        i === CHART.length - 1 ? "bg-primary" : "bg-primary/25"
                      )}
                      style={{ height: `${Math.round((value / peak) * 90)}px` }}
                    />
                    <span className="text-[9px] text-[#999]">{months[i]}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <div className="rounded-[12px] bg-primary p-3 text-white">
                <p className="text-[11px] font-medium" dir="auto">
                  {t("preview.monthlyTitle")}
                </p>
                <p className="mt-1 text-[10px] text-white/75">
                  {t("preview.monthlyLine", { count: 36, amount: 500 })}
                </p>
                <div className="mt-2 h-1.5 rounded-full bg-white/20">
                  <div className="h-full w-[72%] rounded-full bg-accent" />
                </div>
              </div>
              <div className="flex flex-col rounded-[12px] border border-border p-3">
                <p className="mb-1.5 text-[11px] font-medium text-foreground">
                  {t("preview.employeesTitle")}
                </p>
                {EMPLOYEES.map(({ key, booked }) => {
                  const name = t(`preview.sample.${key}`);
                  return (
                    <div key={key} className="flex items-center gap-2 py-1">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent/30 text-[9px] font-medium text-primary">
                        {name.charAt(0)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[10px] text-foreground">{name}</span>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-1.5 py-0.5 text-[9px]",
                          booked ? "bg-accent/30 text-primary" : "bg-[#f4f7f7] text-[#666]"
                        )}
                      >
                        {booked ? t("preview.statusBooked") : t("preview.statusCredit")}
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
