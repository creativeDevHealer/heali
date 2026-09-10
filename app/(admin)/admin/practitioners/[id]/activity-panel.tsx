"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { cn } from "@/lib/utils";
import { fetchPractitionerActivity } from "../actions";

/**
 * The treatments and patients linked to a therapist — admin requirements
 * 2026-09. Each patient links to their own admin page.
 */
export function PractitionerActivityPanel({ practitionerId }: { practitionerId: string }) {
  const t = useTranslations("adminPanel.practitioners");
  const [tab, setTab] = useState<"bookings" | "patients">("bookings");
  const { data, isLoading } = useQuery({
    queryKey: ["admin-practitioner-activity", practitionerId],
    queryFn: () => fetchPractitionerActivity(practitionerId),
  });

  return (
    <div className="rounded-[12px] border border-border bg-white p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[18px] font-medium text-black">{t("activityTitle")}</h2>
        <div className="flex gap-2">
          {(["bookings", "patients"] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-[14px] transition-colors",
                tab === key ? "bg-primary text-white" : "bg-[#f4f7f7] text-foreground"
              )}
            >
              {key === "bookings"
                ? t("bookingsTab", { count: data?.bookings.length ?? 0 })
                : t("patientsTab", { count: data?.patients.length ?? 0 })}
            </button>
          ))}
        </div>
      </div>

      {isLoading || !data ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : tab === "bookings" ? (
        data.bookings.length === 0 ? (
          <p className="py-6 text-center text-[14px] text-muted-foreground">{t("noBookings")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-[14px]">
              <thead>
                <tr className="border-b border-border text-[13px] text-muted-foreground">
                  <th className="py-2 text-start font-medium">{t("colDate")}</th>
                  <th className="py-2 text-start font-medium">{t("colPatient")}</th>
                  <th className="py-2 text-start font-medium">{t("colTreatment")}</th>
                  <th className="py-2 text-start font-medium">{t("colStatus")}</th>
                  <th className="py-2 text-start font-medium">{t("colPrice")}</th>
                </tr>
              </thead>
              <tbody>
                {data.bookings.map((b) => (
                  <tr key={b.id} className="border-b border-border/50 last:border-0">
                    <td className="py-2 tabular-nums text-black">
                      {b.scheduledDate} <span className="text-muted-foreground">{b.scheduledTime.slice(0, 5)}</span>
                    </td>
                    <td className="py-2">
                      <Link href={`/admin/patients/${b.patientId}`} className="text-primary hover:underline">
                        {b.patientName}
                      </Link>
                    </td>
                    <td className="py-2 text-muted-foreground">{b.domainName}</td>
                    <td className="py-2">
                      <StatusBadge status={b.status as "requested" | "confirmed" | "completed" | "canceled" | "declined"} />
                    </td>
                    <td className="py-2 tabular-nums text-black">₪{b.price}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : data.patients.length === 0 ? (
        <p className="py-6 text-center text-[14px] text-muted-foreground">{t("noPatients")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-[14px]">
            <thead>
              <tr className="border-b border-border text-[13px] text-muted-foreground">
                <th className="py-2 text-start font-medium">{t("colPatient")}</th>
                <th className="py-2 text-start font-medium">{t("colSessions")}</th>
                <th className="py-2 text-start font-medium">{t("colLastSession")}</th>
              </tr>
            </thead>
            <tbody>
              {data.patients.map((p) => (
                <tr key={p.id} className="border-b border-border/50 last:border-0">
                  <td className="py-2">
                    <Link href={`/admin/patients/${p.id}`} className="text-primary hover:underline">
                      {p.name}
                    </Link>
                    <span className="block text-[12px] text-muted-foreground" dir="ltr">{p.email}</span>
                  </td>
                  <td className="py-2 tabular-nums text-black">{p.sessions}</td>
                  <td className="py-2 tabular-nums text-muted-foreground">{p.lastSession}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
