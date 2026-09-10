"use server";

import { requireAdmin } from "@/lib/auth/require-admin";
import { Ga4Error, ga4Credentials, runGa4Realtime, runGa4Reports } from "@/lib/analytics/ga4-data";

/**
 * The website-analytics dashboard (client, 2026-09-11): the Google Analytics
 * data — traffic, pages, sources and every event the site reports — shown
 * inside the admin panel rather than only in GA itself.
 */

export interface NamedCount {
  name: string;
  value: number;
}

export interface WebAnalyticsData {
  totals: {
    users: number;
    newUsers: number;
    sessions: number;
    pageViews: number;
    /** 0–1. */
    engagementRate: number;
    /** Seconds. */
    avgSessionDuration: number;
    events: number;
  };
  daily: { date: string; users: number; sessions: number; pageViews: number }[];
  events: { name: string; count: number; users: number }[];
  pages: { path: string; views: number; users: number }[];
  channels: NamedCount[];
  sources: NamedCount[];
  devices: NamedCount[];
  cities: NamedCount[];
  audience: NamedCount[];
}

export type WebAnalyticsView =
  | { status: "not_configured" }
  | { status: "error"; error: string }
  | ({ status: "ok" } & WebAnalyticsData);

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** GA only returns days that had traffic; the chart needs every day. */
function fillDays(from: string, to: string, rows: WebAnalyticsData["daily"]): WebAnalyticsData["daily"] {
  if (!DATE.test(from) || !DATE.test(to)) return rows;
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const out: WebAnalyticsData["daily"] = [];
  const cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  for (let guard = 0; cursor <= end && guard < 400; guard++) {
    const date = cursor.toISOString().slice(0, 10);
    out.push(byDate.get(date) ?? { date, users: 0, sessions: 0, pageViews: 0 });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

const named = (rows: { dimensions: string[]; metrics: number[] }[]): NamedCount[] =>
  rows.map((r) => ({ name: r.dimensions[0] ?? "", value: r.metrics[0] ?? 0 }));

export async function fetchWebAnalytics(range: { from: string; to: string }): Promise<WebAnalyticsView> {
  if (!(await requireAdmin())) return { status: "error", error: "forbidden" };
  if (!ga4Credentials()) return { status: "not_configured" };

  const from = DATE.test(range.from) ? range.from : "28daysAgo";
  const to = DATE.test(range.to) ? range.to : "today";

  try {
    const [totals, daily, events, pages, channels, sources, devices, cities, audience] = await runGa4Reports(
      { from, to },
      [
        {
          metrics: [
            "activeUsers",
            "newUsers",
            "sessions",
            "screenPageViews",
            "engagementRate",
            "averageSessionDuration",
            "eventCount",
          ],
        },
        {
          dimensions: ["date"],
          metrics: ["activeUsers", "sessions", "screenPageViews"],
          orderBy: { dimension: "date" },
          limit: 400,
        },
        { dimensions: ["eventName"], metrics: ["eventCount", "totalUsers"], orderBy: { metric: "eventCount" }, limit: 100 },
        { dimensions: ["pagePath"], metrics: ["screenPageViews", "activeUsers"], orderBy: { metric: "screenPageViews" }, limit: 15 },
        { dimensions: ["sessionDefaultChannelGroup"], metrics: ["sessions"], orderBy: { metric: "sessions" }, limit: 12 },
        { dimensions: ["sessionSourceMedium"], metrics: ["sessions"], orderBy: { metric: "sessions" }, limit: 10 },
        { dimensions: ["deviceCategory"], metrics: ["activeUsers"], orderBy: { metric: "activeUsers" } },
        { dimensions: ["city"], metrics: ["activeUsers"], orderBy: { metric: "activeUsers" }, limit: 10 },
        { dimensions: ["newVsReturning"], metrics: ["activeUsers"], orderBy: { metric: "activeUsers" } },
      ]
    );

    const t = totals[0]?.metrics ?? [];
    return {
      status: "ok",
      totals: {
        users: t[0] ?? 0,
        newUsers: t[1] ?? 0,
        sessions: t[2] ?? 0,
        pageViews: t[3] ?? 0,
        engagementRate: t[4] ?? 0,
        avgSessionDuration: t[5] ?? 0,
        events: t[6] ?? 0,
      },
      daily: fillDays(
        from,
        to,
        daily.map((r) => {
          const d = r.dimensions[0] ?? "";
          return {
            date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`,
            users: r.metrics[0] ?? 0,
            sessions: r.metrics[1] ?? 0,
            pageViews: r.metrics[2] ?? 0,
          };
        })
      ),
      events: events.map((r) => ({ name: r.dimensions[0] ?? "", count: r.metrics[0] ?? 0, users: r.metrics[1] ?? 0 })),
      pages: pages.map((r) => ({ path: r.dimensions[0] ?? "", views: r.metrics[0] ?? 0, users: r.metrics[1] ?? 0 })),
      channels: named(channels),
      sources: named(sources),
      devices: named(devices),
      cities: named(cities),
      audience: named(audience).filter((a) => a.name === "new" || a.name === "returning"),
    };
  } catch (err) {
    console.error("[fetchWebAnalytics] failed:", err);
    return { status: "error", error: err instanceof Ga4Error ? err.message : "unexpected" };
  }
}

/** Visitors in the last 30 minutes, or null when GA can't be read. */
export async function fetchRealtimeVisitors(): Promise<{ activeUsers: number } | null> {
  if (!(await requireAdmin())) return null;
  if (!ga4Credentials()) return null;
  try {
    const rows = await runGa4Realtime(["activeUsers"]);
    return { activeUsers: rows[0]?.metrics[0] ?? 0 };
  } catch (err) {
    console.error("[fetchRealtimeVisitors] failed:", err);
    return null;
  }
}
