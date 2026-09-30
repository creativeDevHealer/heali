"use client";

import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Activity, Users, DollarSign, TrendingUp, MoreVertical, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { RatingsWidget } from "./ratings-widget";
import { ThreeDotsMenu } from "@/components/shared/three-dots-menu";
import { MinorBookingDetails } from "@/components/shared/minor-booking-details";
import { BookingLifecycleBadge } from "@/components/shared/booking-lifecycle-badge";
import { toast } from "sonner";
import {
  fetchDashboardData,
  approveBooking,
  declineBooking,
} from "./actions";
import { AwaitingReportSection, useBookingLifecycleActions } from "./booking-lifecycle-actions";

/** Translation key for the time-of-day greeting, resolved at render time. */
function getGreetingKey(): string {
  const hour = new Date().getHours();
  if (hour >= 6 && hour < 12) return "dashboard.greetingMorning";
  if (hour >= 12 && hour < 16) return "dashboard.greetingAfternoon";
  if (hour >= 16 && hour < 20) return "dashboard.greetingEvening";
  return "dashboard.greetingNight";
}

export default function PractitionerDashboardPage() {
  const t = useTranslations("practitioner");
  const tStatus = useTranslations("sharedUi");
  const tOptions = useTranslations("bookingOptions");
  const tLifecycle = useTranslations("bookingLifecycle.label");
  const [filterType, setFilterType] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const greetingKey = useMemo(() => getGreetingKey(), []);
  // Report a session's outcome, or cancel a confirmed one — Terms §6, §10.4.
  const lifecycleActions = useBookingLifecycleActions();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["practitioner-dashboard"],
    queryFn: fetchDashboardData,
  });

  const handleApprove = async (id: string) => {
    const res = await approveBooking(id);
    if (res.success) { toast.success(t("core.bookingApproved")); void refetch(); }
    else toast.error(res.error);
  };

  const handleDecline = async (id: string) => {
    const res = await declineBooking(id);
    if (res.success) { toast.success(t("core.bookingDeclined")); void refetch(); }
    else toast.error(res.error);
  };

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

  const stats = data.stats;
  const bookings = data.recentBookings;
  const userName = data.practitionerName;

  const kpis = [
    { label: t("dashboard.kpiClosed"), value: stats?.totalClosed ?? 0, icon: Activity, color: "bg-blue-100 text-blue-600" },
    { label: t("dashboard.kpiActive"), value: stats?.totalActive ?? 0, icon: TrendingUp, color: "bg-yellow-100 text-yellow-600" },
    { label: t("dashboard.kpiPatients"), value: stats?.totalPatients ?? 0, icon: Users, color: "bg-green-100 text-green-600" },
    { label: t("dashboard.kpiRevenue"), value: `₪${(stats?.totalRevenue ?? 0).toLocaleString()}`, icon: DollarSign, color: "bg-purple-100 text-purple-600" },
  ];

  const filteredBookings = bookings.filter((b) => {
    if (filterType && b.domain !== filterType) return false;
    // A lapsed request is stored as cancelled; "expired" narrows to those.
    if (filterStatus === "expired") return b.lifecycle === "expired";
    if (filterStatus && b.status !== filterStatus) return false;
    return true;
  });

  const domainOptions = [...new Set(bookings.map((b) => b.domain).filter(Boolean))];

  return (
    <div className="mx-auto max-w-[1440px] px-4 md:px-[50px] py-6 md:py-10">
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-6">
        {t(greetingKey)}, <span className="text-primary">{userName}</span>
      </h1>

      {/* #32 — average rating and review count, opening the full list. */}
      <RatingsWidget />

      {/* Terms §6.2 / Agreement §7.2 — past sessions the QR didn't verify */}
      <AwaitingReportSection bookings={data.awaitingReport} onReport={lifecycleActions.openReport} />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {kpis.map((kpi) => (
          <div key={kpi.label} className="rounded-[12px] border border-border bg-white p-5 flex items-center gap-4">
            <div className={`size-[48px] rounded-full flex items-center justify-center shrink-0 ${kpi.color}`}>
              <kpi.icon className="size-5" />
            </div>
            <div>
              <p className="text-[13px] text-muted-foreground">{kpi.label}</p>
              <p className="text-[22px] font-bold text-black">{kpi.value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Recent Patients Table */}
      <div className="rounded-[12px] border border-border bg-white p-5">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-4">
          <h2 className="text-[20px] font-semibold text-black">{t("dashboard.recentPatients")}</h2>
          <div className="flex gap-2">
            <div className="relative">
              <select
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
                className="h-[38px] rounded-[8px] border border-border bg-white pe-7 ps-3 text-[13px] appearance-none"
              >
                <option value="">{t("dashboard.filterByType")}</option>
                {domainOptions.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
              <ChevronDown className="absolute top-1/2 left-2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
            </div>
            <div className="relative">
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="h-[38px] rounded-[8px] border border-border bg-white pe-7 ps-3 text-[13px] appearance-none"
              >
                <option value="">{t("dashboard.filterByStatus")}</option>
                <option value="requested">{tStatus("statusPending")}</option>
                <option value="pending_approval">{tStatus("statusPendingApproval")}</option>
                <option value="confirmed">{tStatus("statusConfirmed")}</option>
                <option value="completed">{tStatus("statusCompleted")}</option>
                <option value="canceled">{tStatus("statusCanceled")}</option>
                <option value="expired">{tLifecycle("expired")}</option>
              </select>
              <ChevronDown className="absolute top-1/2 left-2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
            </div>
          </div>
        </div>

        {filteredBookings.length === 0 ? (
          <p className="text-[16px] text-muted-foreground py-6 text-center">{t("dashboard.emptyBookings")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[14px]">
              <thead>
                <tr className="border-b border-border text-[13px] text-muted-foreground">
                  <th className="text-right py-3 pe-4 font-medium">{t("core.colPatientName")}</th>
                  <th className="text-right py-3 pe-4 font-medium">{t("core.colTreatmentType")}</th>
                  <th className="text-right py-3 pe-4 font-medium">{t("core.colDate")}</th>
                  <th className="text-right py-3 pe-4 font-medium">{t("core.colStatus")}</th>
                  <th className="text-right py-3 pe-4 font-medium">{t("dashboard.colAmount")}</th>
                  <th className="py-3 w-[40px]"></th>
                </tr>
              </thead>
              <tbody>
                {filteredBookings.map((b) => {
                  const isPending = ["requested", "pending_approval"].includes(b.status);
                  return (
                    <tr key={b.id} className="border-b border-border/50 last:border-0">
                      <td className="py-3 pe-4">
                        <div className="flex items-center gap-2">
                          <div className="size-[32px] rounded-full bg-muted/20 flex items-center justify-center text-[12px] font-medium text-muted-foreground shrink-0">
                            {b.patientName[0]}
                          </div>
                          <div className="flex flex-col">
                            <span className="text-black">{b.patientName}</span>
                            {/* Terms §4 — booked by a parent/guardian for a minor */}
                            {b.minor && <MinorBookingDetails minor={b.minor} />}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 pe-4 text-[#9f9f9f]">{b.domain}</td>
                      <td className="py-3 pe-4 text-black">
                        {b.scheduledDate}
                        {/* Terms §4 — the session length snapshotted at booking */}
                        {b.durationMinutes && (
                          <span className="block text-[12px] text-muted-foreground">
                            {tOptions("minutesValue", { minutes: b.durationMinutes })}
                          </span>
                        )}
                      </td>
                      <td className="py-3 pe-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={b.status as "requested" | "confirmed" | "completed" | "canceled" | "declined"} />
                          <BookingLifecycleBadge label={b.lifecycle} />
                        </div>
                      </td>
                      <td className="py-3 pe-4 text-black">₪{b.price}</td>
                      <td className="py-3">
                        {isPending ? (
                          <ThreeDotsMenu
                            items={[
                              { label: t("core.approveBooking"), onClick: () => handleApprove(b.id) },
                              { label: t("core.declineBooking"), onClick: () => handleDecline(b.id), destructive: true },
                            ]}
                          />
                        ) : lifecycleActions.menuItemsFor(b).length > 0 ? (
                          <ThreeDotsMenu items={lifecycleActions.menuItemsFor(b)} />
                        ) : (
                          <MoreVertical className="size-4 text-muted-foreground opacity-30" />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {lifecycleActions.dialogs}
    </div>
  );
}
