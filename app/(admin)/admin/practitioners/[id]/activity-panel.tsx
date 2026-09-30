"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { cn } from "@/lib/utils";
import { fetchPractitionerLedger } from "./ledger-actions";
import type { TreatmentPayoutState } from "../../treatments/actions";

const PAYOUT_BADGE: Record<TreatmentPayoutState, string> = {
  paid: "bg-[#e0ffed] text-[#0d8a27]",
  owed: "bg-[#e0ecff] text-[#1e40af]",
  held: "bg-[#FFF4D6] text-[#9A6700]",
  none: "bg-[#f4f7f7] text-muted-foreground",
};

/** The patient's payment, in the words the transactions table already uses. */
function PaymentLabel({ status }: { status: string }) {
  const t = useTranslations("admin.transactions");
  // A package session is "paid", a card one "charged" — both are paid.
  if (status === "charged" || status === "paid")
    return <span className="text-[13px] text-green-600">{t("paymentPaid")}</span>;
  if (status === "credited") return <span className="text-[13px] text-primary">{t("paymentCredited")}</span>;
  if (status === "refunded") return <span className="text-[13px] text-orange-500">{t("paymentRefunded")}</span>;
  return <span className="text-[13px] text-destructive">{t("paymentUnpaid")}</span>;
}

/**
 * The treatments and patients linked to a therapist — Admin Panel Requirements
 * §7. Each treatment shows what the patient paid and where the therapist's
 * payout stands; each patient links to their own admin page.
 */
export function PractitionerActivityPanel({ practitionerId }: { practitionerId: string }) {
  const t = useTranslations("adminPanel.practitioners");
  const tp = useTranslations("adminPlus");
  const locale = useLocale();
  const numberLocale = locale === "he" ? "he-IL" : "en-GB";
  const money = (n: number) => `₪${n.toLocaleString(numberLocale, { maximumFractionDigits: 2 })}`;
  const [tab, setTab] = useState<"bookings" | "patients">("bookings");
  const { data, isLoading } = useQuery({
    queryKey: ["admin-practitioner-activity", practitionerId],
    queryFn: () => fetchPractitionerLedger(practitionerId),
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
            <table className="w-full min-w-[760px] text-[14px]">
              <thead>
                <tr className="border-b border-border text-[13px] text-muted-foreground">
                  <th className="py-2 text-start font-medium">{t("colDate")}</th>
                  <th className="py-2 text-start font-medium">{t("colPatient")}</th>
                  <th className="py-2 text-start font-medium">{t("colTreatment")}</th>
                  <th className="py-2 text-start font-medium">{t("colStatus")}</th>
                  <th className="py-2 text-start font-medium">{t("colPrice")}</th>
                  <th className="py-2 text-start font-medium">{tp("ledger.colPayment")}</th>
                  <th className="py-2 text-start font-medium">{tp("ledger.colPayout")}</th>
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
                    <td className="py-2 tabular-nums text-black">{money(b.price)}</td>
                    <td className="py-2"><PaymentLabel status={b.paymentStatus} /></td>
                    <td className="py-2">
                      <span className="flex flex-col items-start gap-0.5">
                        <span className={cn("rounded-full px-2.5 py-0.5 text-[12px]", PAYOUT_BADGE[b.payoutState])}>
                          {b.payoutState === "paid" && b.paidOutAt
                            ? tp("treatments.paidOn", { date: b.paidOutAt.slice(0, 10) })
                            : tp(`payoutState.${b.payoutState}`)}
                        </span>
                        {b.payout > 0 && (
                          <span className="tabular-nums text-[12px] text-muted-foreground">{money(b.payout)}</span>
                        )}
                        {b.payoutState === "held" && b.holdReason && (
                          <span className="max-w-[200px] text-[12px] text-muted-foreground">{b.holdReason}</span>
                        )}
                      </span>
                    </td>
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
                <th className="py-2 text-start font-medium">{tp("ledger.colLastVisit")}</th>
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
                  <td className="py-2 tabular-nums text-black">{p.treatments}</td>
                  <td className="py-2 tabular-nums text-muted-foreground">{p.lastVisit ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
