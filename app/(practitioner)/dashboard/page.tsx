"use client";

import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Activity, CalendarClock, CheckCircle2, Search, Wallet, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { RatingsWidget } from "./ratings-widget";
import {
  fetchDashboardBookings,
  fetchDashboardSummary,
  type DashboardFilters,
  type DashboardKpi,
  type DashboardKpis,
} from "./kpi-actions";
import {
  AwaitingReportSection,
  useBookingDecisions,
  useBookingLifecycleActions,
} from "./booking-lifecycle-actions";
import { DashboardBookingsTable, PendingApprovalsSection, Pager } from "./bookings-table";
import { useAttendanceQr } from "./attendance-qr-dialog";
import { DASHBOARD_QUERY_KEY } from "./dashboard-cache";
import { PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";

/** Translation key for the time-of-day greeting, resolved at render time. */
function getGreetingKey(): string {
  const hour = new Date().getHours();
  if (hour >= 6 && hour < 12) return "dashboard.greetingMorning";
  if (hour >= 12 && hour < 16) return "dashboard.greetingAfternoon";
  if (hour >= 16 && hour < 20) return "dashboard.greetingEvening";
  return "dashboard.greetingNight";
}

/** A value that settles `delay` ms after it stops changing — for typed filters. */
function useDebounced<T>(value: T, delay = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

const shekels = (n: number) => `₪${n.toLocaleString()}`;

/** The lists that show what Heali pays for each session. */
const PAYOUT_KPIS: DashboardKpi[] = [
  "completed",
  "completedPaid",
  "completedPending",
  "revenue",
  "revenuePaid",
  "revenuePending",
];

/**
 * My Clinic — PRD §10. Each KPI opens its list below; the date range and the
 * patient-name search narrow both the figures and the list. Requests waiting
 * for approval and sessions waiting for a report sit above, in full.
 */
export default function PractitionerDashboardPage() {
  const t = useTranslations("practitioner");
  const tDash = useTranslations("practitionerPlus.dashboard");
  const greetingKey = useMemo(() => getGreetingKey(), []);
  // Report a session's outcome, or cancel a confirmed one — Terms §6, §10.4.
  const lifecycleActions = useBookingLifecycleActions();
  const decisions = useBookingDecisions();
  // Client, 2026-10-06 — the code shown at the end of a session.
  const { openAttendanceQr, attendanceQrDialog } = useAttendanceQr();

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [patientInput, setPatientInput] = useState("");
  const patient = useDebounced(patientInput.trim());
  const filters: DashboardFilters = useMemo(() => ({ from, to, patient }), [from, to, patient]);
  const [kpi, setKpi] = useState<DashboardKpi>("total");
  const [page, setPage] = useState(1);
  const hasFilters = Boolean(from || to || patientInput);

  const summary = useQuery({
    queryKey: [...DASHBOARD_QUERY_KEY, "summary", filters],
    queryFn: () => fetchDashboardSummary(filters),
    // Keep the figures on screen while a new filter loads, not a spinner.
    placeholderData: keepPreviousData,
  });

  const list = useQuery({
    queryKey: [...DASHBOARD_QUERY_KEY, "bookings", filters, kpi, page],
    queryFn: () => fetchDashboardBookings(filters, kpi, page),
    placeholderData: keepPreviousData,
  });

  const openKpi = (next: DashboardKpi) => {
    setKpi(next);
    setPage(1);
  };
  const clearFilters = () => {
    setFrom("");
    setTo("");
    setPatientInput("");
    setPage(1);
  };

  if (summary.isLoading) {
    return <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  }
  if (summary.isError || !summary.data) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("core.loadError")}</p>
        <Button onClick={() => void summary.refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("core.retry")}</Button>
      </div>
    );
  }

  const { kpis, practitionerName, pendingApprovals, awaitingReport } = summary.data;
  const kpiLabels: Record<DashboardKpi, string> = {
    total: t("dashboard.totalTreatments"),
    upcoming: t("dashboard.upcomingTreatments"),
    completed: tDash("kpiCompleted"),
    completedPaid: t("dashboard.completedPaid"),
    completedPending: tDash("completedPendingPayout"),
    canceled: t("dashboard.canceledTreatments"),
    revenue: tDash("kpiRevenue"),
    revenuePaid: t("dashboard.revenuePaid"),
    revenuePending: t("dashboard.revenuePending"),
  };

  return (
    <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-6">
        {t(greetingKey)}, <span className="text-primary">{practitionerName}</span>
      </h1>

      {/* #32 — average rating and review count, opening the full list. */}
      <RatingsWidget />

      {/* Terms §6.2 / Agreement §7.2 — past sessions the QR didn't verify */}
      <AwaitingReportSection bookings={awaitingReport} onReport={lifecycleActions.openReport} />

      {/* Terms §5.2 — every request waiting for an answer, never paged away */}
      <PendingApprovalsSection bookings={pendingApprovals} decisions={decisions} />

      {/* PRD §10 — filters: by date, by patient name */}
      <div className="mb-6 flex flex-col gap-3 rounded-[12px] border border-border bg-white p-4 md:flex-row md:items-end">
        <div className="flex flex-col gap-1">
          <label htmlFor="dashboard-from" className="text-[13px] text-muted-foreground">
            {tDash("fromDate")}
          </label>
          <Input
            id="dashboard-from"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
            className="h-[44px] md:w-[180px]"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="dashboard-to" className="text-[13px] text-muted-foreground">
            {tDash("toDate")}
          </label>
          <Input
            id="dashboard-to"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
            className="h-[44px] md:w-[180px]"
          />
        </div>
        <div className="flex flex-1 flex-col gap-1">
          <label htmlFor="dashboard-patient" className="text-[13px] text-muted-foreground">
            {tDash("patientFilter")}
          </label>
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id="dashboard-patient"
              type="search"
              value={patientInput}
              onChange={(e) => {
                setPatientInput(e.target.value);
                setPage(1);
              }}
              placeholder={tDash("patientFilterPlaceholder")}
              className="h-[44px] ps-9"
            />
          </div>
        </div>
        {hasFilters && (
          <Button type="button" variant="ghost" onClick={clearFilters} className="h-[44px]">
            {tDash("clearFilters")}
          </Button>
        )}
      </div>

      {/* KPI cards — each opens its list below (PRD §10 drill-down) */}
      <KpiCards kpis={kpis} active={kpi} onOpen={openKpi} labels={kpiLabels} />

      {/* The list the active KPI opened */}
      <section
        aria-labelledby="dashboard-list-title"
        className="rounded-[12px] border border-border bg-white p-5"
      >
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="dashboard-list-title" className="text-[20px] font-semibold text-black">
            {kpiLabels[kpi]}
          </h2>
          {list.data && (
            <span className="text-[14px] text-muted-foreground">
              {tDash("resultsCount", { count: list.data.total })}
            </span>
          )}
        </div>

        {list.isLoading ? (
          <div className="flex justify-center py-10"><Spinner /></div>
        ) : list.isError ? (
          <div className="flex flex-col items-center gap-3 py-8">
            <p className="text-[15px] text-muted-foreground">{t("core.loadError")}</p>
            <Button onClick={() => void list.refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("core.retry")}</Button>
          </div>
        ) : !list.data || list.data.rows.length === 0 ? (
          <p className="text-[16px] text-muted-foreground py-6 text-center">
            {hasFilters ? tDash("emptyFiltered") : t("dashboard.emptyBookings")}
          </p>
        ) : (
          <div className={cn(list.isPlaceholderData && "opacity-60 transition-opacity")}>
            <DashboardBookingsTable
              rows={list.data.rows}
              amountLabel={t("dashboard.colAmount")}
              showPayout={PAYOUT_KPIS.includes(kpi)}
              decisions={decisions}
              lifecycleActions={lifecycleActions}
              onShowAttendanceQr={openAttendanceQr}
            />
            <Pager
              page={list.data.page}
              pageSize={list.data.pageSize}
              total={list.data.total}
              onPage={setPage}
              isFetching={list.isFetching}
            />
          </div>
        )}
      </section>

      {lifecycleActions.dialogs}
      {attendanceQrDialog}
    </div>
  );
}

/**
 * PRD §10 — total, upcoming, completed (paid / pending payout), canceled,
 * revenue (paid / pending payout). A card opens its list; the paid and
 * pending halves of the split cards open theirs.
 */
function KpiCards({
  kpis,
  active,
  onOpen,
  labels,
}: {
  kpis: DashboardKpis;
  active: DashboardKpi;
  onOpen: (kpi: DashboardKpi) => void;
  labels: Record<DashboardKpi, string>;
}) {
  const tDash = useTranslations("practitionerPlus.dashboard");
  const cards: {
    kpi: DashboardKpi;
    value: string;
    icon: typeof Activity;
    color: string;
    note?: string;
    split?: { kpi: DashboardKpi; label: string; value: string }[];
  }[] = [
    {
      kpi: "total",
      value: kpis.total.toLocaleString(),
      icon: Activity,
      color: "bg-blue-100 text-blue-600",
      note: tDash("patientsCount", { count: kpis.patients }),
    },
    {
      kpi: "upcoming",
      value: kpis.upcoming.toLocaleString(),
      icon: CalendarClock,
      color: "bg-yellow-100 text-yellow-600",
    },
    {
      kpi: "completed",
      value: kpis.completed.toLocaleString(),
      icon: CheckCircle2,
      color: "bg-green-100 text-green-600",
      split: [
        { kpi: "completedPaid", label: tDash("paid"), value: kpis.completedPaid.toLocaleString() },
        { kpi: "completedPending", label: tDash("pendingPayout"), value: kpis.completedPending.toLocaleString() },
      ],
    },
    {
      kpi: "canceled",
      value: kpis.canceled.toLocaleString(),
      icon: XCircle,
      color: "bg-red-100 text-destructive",
    },
    {
      kpi: "revenue",
      value: shekels(kpis.revenuePaid + kpis.revenuePending),
      icon: Wallet,
      color: "bg-purple-100 text-purple-600",
      split: [
        { kpi: "revenuePaid", label: tDash("paid"), value: shekels(kpis.revenuePaid) },
        { kpi: "revenuePending", label: tDash("pendingPayout"), value: shekels(kpis.revenuePending) },
      ],
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4 mb-8">
      {cards.map((card) => {
        const familyActive = active === card.kpi || card.split?.some((s) => s.kpi === active);
        return (
          <div
            key={card.kpi}
            className={cn(
              "flex flex-col rounded-[12px] border bg-white transition-colors",
              familyActive ? "border-primary ring-1 ring-primary" : "border-border"
            )}
          >
            <button
              type="button"
              onClick={() => onOpen(card.kpi)}
              aria-pressed={active === card.kpi}
              className="flex items-center gap-4 rounded-[12px] p-5 text-start hover:bg-muted/50"
            >
              <span className={cn("size-[48px] rounded-full flex items-center justify-center shrink-0", card.color)}>
                <card.icon className="size-5" aria-hidden />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-[13px] text-muted-foreground">{labels[card.kpi]}</span>
                <span className="text-[22px] font-bold text-black">{card.value}</span>
                {card.note && <span className="text-[12px] text-muted-foreground">{card.note}</span>}
              </span>
            </button>
            {card.split && (
              <div className="mt-auto grid grid-cols-2 border-t border-border">
                {card.split.map((part, i) => (
                  <button
                    key={part.kpi}
                    type="button"
                    onClick={() => onOpen(part.kpi)}
                    aria-pressed={active === part.kpi}
                    aria-label={`${labels[part.kpi]}: ${part.value}`}
                    className={cn(
                      "flex flex-col items-start px-4 py-2.5 text-start hover:bg-muted/50",
                      i === 0 && "border-e border-border",
                      i === 0 ? "rounded-es-[12px]" : "rounded-ee-[12px]",
                      active === part.kpi && "bg-accent/20"
                    )}
                  >
                    <span className="text-[12px] text-muted-foreground">{part.label}</span>
                    <span className="text-[15px] font-semibold text-black">{part.value}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
