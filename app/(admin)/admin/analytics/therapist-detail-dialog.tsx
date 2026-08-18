"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { fetchTherapistDetail } from "./actions";

// Only the colour lives here; labels resolve through the `sharedUi` namespace.
const INVOICE_STATUS: Record<string, { labelKey: string; className: string }> = {
  draft: { labelKey: "statusDraft", className: "bg-[#f1f5f4] text-[#4a6260]" },
  pending_approval: {
    labelKey: "statusPendingApproval",
    className: "bg-[#fff4d6] text-[#8a5d00]",
  },
  approved: { labelKey: "statusApproved", className: "bg-[#e0ffed] text-[#0d8a27]" },
};

/** Booking statuses shown in the session history, keyed to `sharedUi`. */
const SESSION_STATUS_KEY: Record<string, string> = {
  requested: "statusRequested",
  pending_practitioner_approval: "statusPendingApproval",
  confirmed: "statusConfirmed",
  completed: "statusCompleted",
  canceled: "statusCanceled",
  cancelled: "statusCanceled",
  declined: "statusDeclined",
};

/** T81 — monthly revenue, session history and receipt status for one therapist. */
export function TherapistDetailDialog({
  practitionerId,
  onClose,
}: {
  practitionerId: string;
  onClose: () => void;
}) {
  const t = useTranslations("admin.analytics");
  const tShared = useTranslations("sharedUi");
  const locale = useLocale();
  const intlLocale = locale === "he" ? "he-IL" : "en-GB";

  const { data, isLoading } = useQuery({
    queryKey: ["admin-therapist-detail", practitionerId],
    queryFn: () => fetchTherapistDetail(practitionerId),
  });

  const maxRevenue = Math.max(...(data?.monthlyRevenue ?? []).map((m) => m.revenue), 1);

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-[840px] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{data?.name ?? t("therapistFallback")}</DialogTitle>
        </DialogHeader>

        {isLoading || !data ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <Link
              href={`/admin/practitioners/${practitionerId}`}
              className="text-[14px] text-primary hover:underline"
            >
              {t("fullProfileLink")}
            </Link>

            <section>
              <h3 className="mb-3 text-[15px] font-medium text-foreground">
                {t("monthlyRevenue")}
              </h3>
              {data.monthlyRevenue.length === 0 ? (
                <p className="text-[14px] text-muted-foreground">{t("noCompletedSessions")}</p>
              ) : (
                <div className="flex h-[150px] items-end gap-2">
                  {data.monthlyRevenue.map((m) => (
                    <div key={m.month} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                      <span className="text-[11px] tabular-nums text-muted-foreground">
                        ₪{m.revenue}
                      </span>
                      <div
                        className="w-full rounded-t-[4px] bg-primary"
                        style={{
                          height: `${Math.max(2, Math.round((m.revenue / maxRevenue) * 100))}%`,
                        }}
                      />
                      <span className="text-[11px] tabular-nums text-muted-foreground">
                        {m.month.slice(5)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h3 className="mb-3 text-[15px] font-medium text-foreground">
                {t("invoiceStatusTitle")}
              </h3>
              {data.invoices.length === 0 ? (
                <p className="text-[14px] text-muted-foreground">{t("noInvoicesYet")}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[14px]">
                    <thead>
                      <tr className="border-b border-border text-[13px] text-muted-foreground">
                        <th className="px-3 py-2 text-start font-medium">{t("colPeriod")}</th>
                        <th className="px-3 py-2 text-start font-medium">{t("colSessions")}</th>
                        <th className="px-3 py-2 text-start font-medium">{t("colAmount")}</th>
                        <th className="px-3 py-2 text-start font-medium">{t("colStatus")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.invoices.map((i) => (
                        <tr key={i.period} className="border-b border-border/50 last:border-0">
                          <td className="px-3 py-2 tabular-nums text-foreground">{i.period}</td>
                          <td className="px-3 py-2 tabular-nums text-foreground">{i.sessions}</td>
                          <td className="px-3 py-2 tabular-nums text-foreground">₪{i.amount}</td>
                          <td className="px-3 py-2">
                            <span
                              className={cn(
                                "rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                                INVOICE_STATUS[i.status]?.className ?? "bg-muted text-foreground"
                              )}
                            >
                              {INVOICE_STATUS[i.status]
                                ? tShared(INVOICE_STATUS[i.status].labelKey)
                                : i.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section>
              <h3 className="mb-3 text-[15px] font-medium text-foreground">
                {t("sessionHistory")}
              </h3>
              <div className="max-h-[280px] overflow-auto">
                <table className="w-full text-[14px]">
                  <thead>
                    <tr className="border-b border-border text-[13px] text-muted-foreground">
                      <th className="px-3 py-2 text-start font-medium">{t("colDate")}</th>
                      <th className="px-3 py-2 text-start font-medium">{t("colPatient")}</th>
                      <th className="px-3 py-2 text-start font-medium">{t("colStatus")}</th>
                      <th className="px-3 py-2 text-start font-medium">{t("colAmount")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sessions.map((s) => (
                      <tr key={s.id} className="border-b border-border/50 last:border-0">
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">
                          {new Date(s.date).toLocaleDateString(intlLocale)}
                        </td>
                        <td className="px-3 py-2 text-foreground">{s.patientName}</td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {s.verified
                            ? tShared("statusVerified")
                            : SESSION_STATUS_KEY[s.status]
                              ? tShared(SESSION_STATUS_KEY[s.status])
                              : s.status}
                        </td>
                        <td className="px-3 py-2 tabular-nums text-foreground">₪{s.amount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
