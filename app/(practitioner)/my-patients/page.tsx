"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Search, MoreVertical } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { ThreeDotsMenu } from "@/components/shared/three-dots-menu";
import { EmptyState } from "@/components/shared/empty-state";
import { MinorBookingDetails } from "@/components/shared/minor-booking-details";
import { toast } from "sonner";
import { fetchDashboardData, approveBooking, declineBooking } from "../dashboard/actions";

export default function MyPatientsPage() {
  const t = useTranslations("practitioner");
  const tOptions = useTranslations("bookingOptions");
  const [search, setSearch] = useState("");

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

  const bookings = data.recentBookings;
  const filtered = bookings.filter((b) =>
    !search || b.patientName.includes(search) || b.domain.includes(search)
  );

  return (
    <div className="mx-auto max-w-[1440px] px-4 md:px-[50px] py-6 md:py-10">
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-6">{t("patients.title")}</h1>

      {/* Search */}
      <div className="flex items-center gap-3 mb-6">
        <div className="relative flex-1 max-w-[400px]">
          <Search className="absolute top-1/2 right-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("patients.searchPlaceholder")}
            className="pe-10 h-[50px]"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState title={t("patients.emptyTitle")} description={t("patients.emptyDescription")} />
      ) : (
        <div className="rounded-[12px] border border-border bg-white overflow-x-auto">
          <table className="w-full text-[14px]">
            <thead>
              <tr className="border-b border-border text-[13px] text-muted-foreground">
                <th className="text-right py-3 px-4 font-medium">{t("core.colPatientName")}</th>
                <th className="text-right py-3 px-4 font-medium">{t("core.colTreatmentType")}</th>
                <th className="text-right py-3 px-4 font-medium">{t("core.colDate")}</th>
                <th className="text-right py-3 px-4 font-medium">{t("core.colStatus")}</th>
                <th className="text-right py-3 px-4 font-medium">{t("patients.colPayments")}</th>
                <th className="py-3 px-2 w-[40px]"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((b) => {
                const isPending = ["requested", "pending_approval"].includes(b.status);
                return (
                  <tr key={b.id} className="border-b border-border/50 last:border-0">
                    <td className="py-3 px-4">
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
                    <td className="py-3 px-4 text-[#9f9f9f]">{b.domain}</td>
                    <td className="py-3 px-4 text-black">
                      {b.scheduledDate}
                      {/* Terms §4 — the session length snapshotted at booking */}
                      {b.durationMinutes && (
                        <span className="block text-[12px] text-muted-foreground">
                          {tOptions("minutesValue", { minutes: b.durationMinutes })}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge status={b.status as "requested" | "confirmed" | "completed" | "canceled" | "declined"} />
                    </td>
                    <td className="py-3 px-4 text-black">₪{b.price}</td>
                    <td className="py-3 px-2">
                      {isPending ? (
                        <ThreeDotsMenu
                          items={[
                            { label: t("core.approveBooking"), onClick: () => handleApprove(b.id) },
                            { label: t("core.declineBooking"), onClick: () => handleDecline(b.id), destructive: true },
                          ]}
                        />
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
  );
}
