"use client";

import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shared/empty-state";
import { cn } from "@/lib/utils";
import { fetchDashboardBookings, type DashboardFilters } from "../dashboard/kpi-actions";
import {
  useBookingDecisions,
  useBookingLifecycleActions,
} from "../dashboard/booking-lifecycle-actions";
import { DashboardBookingsTable, Pager } from "../dashboard/bookings-table";
import { DASHBOARD_QUERY_KEY } from "../dashboard/dashboard-cache";
import { PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";

/**
 * My Patients — UI 18.3. Every booking, newest first, searchable by patient
 * name and paged on the server. It used to reuse the dashboard's "ten most
 * recent" list and filter those in the browser, so a patient seen last month
 * could not be found at all.
 */
export default function MyPatientsPage() {
  const t = useTranslations("practitioner");
  const [search, setSearch] = useState("");
  const [patient, setPatient] = useState("");
  const [page, setPage] = useState(1);
  const decisions = useBookingDecisions();
  const lifecycleActions = useBookingLifecycleActions();

  // The search goes to the server once typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setPatient(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const filters: DashboardFilters = useMemo(() => ({ patient }), [patient]);
  const { data, isLoading, isError, refetch, isFetching, isPlaceholderData } = useQuery({
    queryKey: [...DASHBOARD_QUERY_KEY, "bookings", filters, "total", page],
    queryFn: () => fetchDashboardBookings(filters, "total", page),
    placeholderData: keepPreviousData,
  });

  if (isLoading) {
    return <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  }
  if (isError || !data) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("core.loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("core.retry")}</Button>
      </div>
    );
  }

  return (
    <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-6">{t("patients.title")}</h1>

      {/* Search */}
      <div className="flex items-center gap-3 mb-6">
        <div className="relative flex-1 max-w-[400px]">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 size-[18px] text-muted-foreground"
          />
          <Input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={t("patients.searchPlaceholder")}
            aria-label={t("patients.searchPlaceholder")}
            className="ps-10 h-[50px]"
          />
        </div>
      </div>

      {data.rows.length === 0 ? (
        <EmptyState title={t("patients.emptyTitle")} description={t("patients.emptyDescription")} />
      ) : (
        <div
          className={cn(
            "rounded-[12px] border border-border bg-white p-4",
            isPlaceholderData && "opacity-60 transition-opacity"
          )}
        >
          <DashboardBookingsTable
            rows={data.rows}
            amountLabel={t("patients.colPayments")}
            showPayout={false}
            decisions={decisions}
            lifecycleActions={lifecycleActions}
          />
          <Pager
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPage={setPage}
            isFetching={isFetching}
          />
        </div>
      )}

      {lifecycleActions.dialogs}
    </div>
  );
}
