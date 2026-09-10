"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/ui/form-field";
import { cn } from "@/lib/utils";
import { fetchRealtimeVisitors, fetchWebAnalytics, type WebAnalyticsData } from "./actions";

function isoOf(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
}

function lastDays(days: number) {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - (days - 1));
  return { from: isoOf(from), to: isoOf(to) };
}

const PRESETS = [
  { days: 7, labelKey: "range7" },
  { days: 28, labelKey: "range28" },
  { days: 90, labelKey: "range90" },
  { days: 365, labelKey: "range365" },
] as const;

/** GA event name → its label under `events`. Anything else shows its raw name. */
const EVENT_LABEL_KEYS: Record<string, string> = {
  page_view: "pageView",
  session_start: "sessionStart",
  first_visit: "firstVisit",
  user_engagement: "userEngagement",
  scroll: "scroll",
  click: "click",
  view_search_results: "viewSearchResults",
  form_start: "formStart",
  form_submit: "formSubmit",
  file_download: "fileDownload",
  sign_up: "signUp",
  login: "login",
  search: "search",
  view_item: "viewItem",
  select_content: "selectContent",
  begin_checkout: "beginCheckout",
  booking_request: "bookingRequest",
  purchase: "purchase",
  assistant_start: "assistantStart",
  assistant_complete: "assistantComplete",
  generate_lead: "generateLead",
};

/** The actions the site reports itself (lib/analytics/events.ts), as cards. */
const KEY_ACTIONS = [
  "sign_up",
  "login",
  "search",
  "view_item",
  "begin_checkout",
  "booking_request",
  "purchase",
  "assistant_complete",
];

const CHANNEL_KEYS: Record<string, string> = {
  Direct: "direct",
  "Organic Search": "organicSearch",
  "Organic Social": "organicSocial",
  Referral: "referral",
  "Paid Search": "paidSearch",
  "Paid Social": "paidSocial",
  Email: "email",
  Unassigned: "unassigned",
  "Organic Video": "organicVideo",
  Display: "display",
};
const DEVICE_KEYS = ["desktop", "mobile", "tablet"];

/** Website analytics — the Google Analytics dashboard inside the admin panel. */
export default function AdminWebAnalyticsPage() {
  const t = useTranslations("adminPanel.webAnalytics");
  const locale = useLocale();
  const numberLocale = locale === "he" ? "he-IL" : "en-GB";
  const [preset, setPreset] = useState<number | null>(28);
  const [range, setRange] = useState(() => lastDays(28));

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin-web-analytics", range.from, range.to],
    queryFn: () => fetchWebAnalytics(range),
    staleTime: 5 * 60_000,
  });
  const { data: realtime } = useQuery({
    queryKey: ["admin-web-analytics-realtime"],
    queryFn: fetchRealtimeVisitors,
    enabled: data?.status === "ok",
    refetchInterval: 60_000,
  });

  const num = (n: number) => Math.round(n).toLocaleString(numberLocale);
  const notSet = (name: string) => (!name || name === "(not set)" ? t("notSet") : name);
  const eventLabel = (name: string) =>
    EVENT_LABEL_KEYS[name] ? t(`events.${EVENT_LABEL_KEYS[name]}`) : name;
  const channelLabel = (name: string) =>
    CHANNEL_KEYS[name] ? t(`channel.${CHANNEL_KEYS[name]}`) : notSet(name);
  const deviceLabel = (name: string) => (DEVICE_KEYS.includes(name) ? t(`device.${name}`) : notSet(name));
  const audienceLabel = (name: string) =>
    name === "new" || name === "returning" ? t(`audience.${name}`) : notSet(name);
  const dayLabel = (date: string) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString(numberLocale, {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
  const duration = (seconds: number) => {
    const s = Math.round(seconds);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold text-black md:text-[36px]">{t("title")}</h1>
          <p className="mt-1 text-[14px] text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-[14px]">
          {realtime && (
            <span className="inline-flex items-center gap-2 rounded-full bg-[#e0ffed] px-3 py-1 text-[13px] text-[#0d8a27]">
              <span className="size-2 animate-pulse rounded-full bg-[#0d8a27]" />
              {t("realtime", { count: realtime.activeUsers })}
            </span>
          )}
          <a
            href="https://analytics.google.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            {t("openInGa")}
            <ExternalLink className="size-3.5" />
          </a>
        </div>
      </div>

      {/* Date range */}
      <div className="flex flex-wrap items-end gap-3 rounded-[12px] border border-border bg-white p-4">
        {PRESETS.map((p) => (
          <Button
            key={p.days}
            variant="secondary"
            aria-pressed={preset === p.days}
            className={cn("bg-[#f4f7f7]", preset === p.days && "bg-primary text-white hover:bg-primary/90")}
            onClick={() => {
              setPreset(p.days);
              setRange(lastDays(p.days));
            }}
          >
            {t(p.labelKey)}
          </Button>
        ))}
        <FormField label={t("from")} htmlFor="gaFrom">
          <Input
            id="gaFrom"
            type="date"
            value={range.from}
            max={range.to}
            onChange={(e) => {
              setPreset(null);
              setRange({ ...range, from: e.target.value });
            }}
          />
        </FormField>
        <FormField label={t("to")} htmlFor="gaTo">
          <Input
            id="gaTo"
            type="date"
            value={range.to}
            min={range.from}
            onChange={(e) => {
              setPreset(null);
              setRange({ ...range, to: e.target.value });
            }}
          />
        </FormField>
        {isFetching && !isLoading && <Spinner size="sm" className="mb-3" />}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : !data || data.status === "error" ? (
        <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
          <p className="text-[15px] text-black">{t("loadError")}</p>
          <p className="max-w-[60ch] text-[14px] text-muted-foreground">{t("errorHint")}</p>
          {data?.status === "error" && data.error !== "unexpected" && (
            <p dir="ltr" className="max-w-[70ch] text-[12px] text-muted-foreground">
              {data.error}
            </p>
          )}
          <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">
            {t("retry")}
          </Button>
        </div>
      ) : data.status === "not_configured" ? (
        <section className="rounded-[12px] border border-border bg-white p-6">
          <h2 className="text-[20px] font-semibold text-black">{t("notConfiguredTitle")}</h2>
          <p className="mt-2 max-w-[75ch] text-[14px] text-muted-foreground">{t("notConfiguredBody")}</p>
          <ol className="mt-4 flex max-w-[75ch] list-decimal flex-col gap-2 ps-5 text-[14px] text-black">
            <li>{t("setupStep1")}</li>
            <li>{t("setupStep2")}</li>
            <li>{t("setupStep3")}</li>
          </ol>
          <p className="mt-4 max-w-[75ch] text-[13px] text-muted-foreground">{t("trackingNote")}</p>
        </section>
      ) : (
        <Dashboard
          data={data}
          num={num}
          duration={duration}
          eventLabel={eventLabel}
          channelLabel={channelLabel}
          deviceLabel={deviceLabel}
          audienceLabel={audienceLabel}
          notSet={notSet}
          dayLabel={dayLabel}
        />
      )}
    </div>
  );
}

function Dashboard({
  data,
  num,
  duration,
  eventLabel,
  channelLabel,
  deviceLabel,
  audienceLabel,
  notSet,
  dayLabel,
}: {
  data: WebAnalyticsData;
  num: (n: number) => string;
  duration: (seconds: number) => string;
  eventLabel: (name: string) => string;
  channelLabel: (name: string) => string;
  deviceLabel: (name: string) => string;
  audienceLabel: (name: string) => string;
  notSet: (name: string) => string;
  dayLabel: (date: string) => string;
}) {
  const t = useTranslations("adminPanel.webAnalytics");
  const eventCounts = new Map(data.events.map((e) => [e.name, e.count]));
  const maxUsers = Math.max(...data.daily.map((d) => d.users), 1);

  return (
    <div className="flex flex-col gap-6">
      {/* Headline numbers */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-7">
        <Stat label={t("kpiUsers")} value={num(data.totals.users)} tone="primary" />
        <Stat label={t("kpiNewUsers")} value={num(data.totals.newUsers)} />
        <Stat label={t("kpiSessions")} value={num(data.totals.sessions)} />
        <Stat label={t("kpiPageViews")} value={num(data.totals.pageViews)} />
        <Stat label={t("kpiEngagement")} value={`${Math.round(data.totals.engagementRate * 100)}%`} />
        <Stat label={t("kpiDuration")} value={duration(data.totals.avgSessionDuration)} />
        <Stat label={t("kpiEvents")} value={num(data.totals.events)} />
      </div>

      {/* The actions the site reports itself */}
      <Card title={t("keyActionsTitle")}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {KEY_ACTIONS.map((name) => (
            <div key={name} className="rounded-[10px] bg-[#fafafa] p-3">
              <p className="text-[13px] text-muted-foreground">{eventLabel(name)}</p>
              <p className="text-[22px] font-semibold tabular-nums text-black">{num(eventCounts.get(name) ?? 0)}</p>
            </div>
          ))}
        </div>
      </Card>

      {/* Users by day */}
      <Card title={t("dailyTitle")}>
        {data.daily.length === 0 ? (
          <p className="text-[14px] text-muted-foreground">{t("none")}</p>
        ) : (
          <div>
            <div className={cn("flex h-[180px] items-end", data.daily.length > 120 ? "gap-0" : "gap-[2px]")}>
              {data.daily.map((d) => (
                <div
                  key={d.date}
                  title={t("dailyTooltip", {
                    date: dayLabel(d.date),
                    users: num(d.users),
                    sessions: num(d.sessions),
                    views: num(d.pageViews),
                  })}
                  className="min-w-0 flex-1 rounded-t-[3px] bg-primary/75 transition-colors hover:bg-primary"
                  style={{ height: `${Math.max(2, Math.round((d.users / maxUsers) * 100))}%` }}
                />
              ))}
            </div>
            <div className="mt-2 flex justify-between text-[12px] text-muted-foreground">
              <span>{dayLabel(data.daily[0].date)}</span>
              <span>{dayLabel(data.daily[data.daily.length - 1].date)}</span>
            </div>
          </div>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Every event */}
        <Card title={t("eventsTitle")}>
          <p className="mb-3 text-[12px] text-muted-foreground">{t("eventsNote")}</p>
          {data.events.length === 0 ? (
            <p className="text-[14px] text-muted-foreground">{t("none")}</p>
          ) : (
            <div className="max-h-[440px] overflow-auto">
              <table className="w-full text-[14px]">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-border text-[13px] text-muted-foreground">
                    <th className="py-2 text-start font-medium">{t("colEvent")}</th>
                    <th className="py-2 text-start font-medium">{t("colCount")}</th>
                    <th className="py-2 text-start font-medium">{t("colUsers")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.events.map((e) => (
                    <tr key={e.name} className="border-b border-border/50 last:border-0">
                      <td className="py-2">
                        <span className="text-black">{eventLabel(e.name)}</span>
                        {EVENT_LABEL_KEYS[e.name] && (
                          <span dir="ltr" className="ms-2 text-[12px] text-muted-foreground">
                            {e.name}
                          </span>
                        )}
                      </td>
                      <td className="py-2 tabular-nums text-black">{num(e.count)}</td>
                      <td className="py-2 tabular-nums text-muted-foreground">{num(e.users)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* Top pages */}
        <Card title={t("pagesTitle")}>
          {data.pages.length === 0 ? (
            <p className="text-[14px] text-muted-foreground">{t("none")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[14px]">
                <thead>
                  <tr className="border-b border-border text-[13px] text-muted-foreground">
                    <th className="py-2 text-start font-medium">{t("colPage")}</th>
                    <th className="py-2 text-start font-medium">{t("colViews")}</th>
                    <th className="py-2 text-start font-medium">{t("colUsers")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pages.map((p) => (
                    <tr key={p.path} className="border-b border-border/50 last:border-0">
                      <td className="py-2">
                        <span dir="ltr" className="break-all text-black">
                          {p.path}
                        </span>
                      </td>
                      <td className="py-2 tabular-nums text-black">{num(p.views)}</td>
                      <td className="py-2 tabular-nums text-muted-foreground">{num(p.users)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        <Card title={t("channelsTitle")}>
          <BarList items={data.channels.map((c) => ({ label: channelLabel(c.name), value: c.value }))} empty={t("none")} format={num} />
        </Card>
        <Card title={t("sourcesTitle")}>
          <BarList items={data.sources.map((c) => ({ label: notSet(c.name), value: c.value }))} empty={t("none")} format={num} ltr />
        </Card>
        <Card title={t("devicesTitle")}>
          <BarList items={data.devices.map((c) => ({ label: deviceLabel(c.name), value: c.value }))} empty={t("none")} format={num} />
        </Card>
        <Card title={t("citiesTitle")}>
          <BarList items={data.cities.map((c) => ({ label: notSet(c.name), value: c.value }))} empty={t("none")} format={num} />
        </Card>
        <Card title={t("audienceTitle")}>
          <BarList items={data.audience.map((c) => ({ label: audienceLabel(c.name), value: c.value }))} empty={t("none")} format={num} />
        </Card>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "primary" }) {
  return (
    <div className="rounded-[12px] border border-border bg-white p-4">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className={cn("text-[24px] font-bold tabular-nums", tone === "primary" ? "text-primary" : "text-black")}>{value}</p>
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

function BarList({
  items,
  empty,
  format,
  ltr,
}: {
  items: { label: string; value: number }[];
  empty: string;
  format: (n: number) => string;
  /** Source / medium values are Latin identifiers ("google / organic"). */
  ltr?: boolean;
}) {
  if (items.length === 0) return <p className="text-[14px] text-muted-foreground">{empty}</p>;
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((item, i) => (
        <li key={`${item.label}-${i}`} className="text-[14px]">
          <div className="flex items-center justify-between gap-3">
            <span dir={ltr ? "ltr" : undefined} className="truncate text-black">
              {item.label}
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{format(item.value)}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-[#f1f5f4]">
            <div
              className="h-full rounded-full bg-primary/70"
              style={{ width: `${Math.max(2, Math.round((item.value / max) * 100))}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
