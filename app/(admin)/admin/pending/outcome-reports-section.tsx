"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  fetchOutcomeReports,
  reviewOutcomeReport,
  type OutcomeReportItem,
} from "./outcome-actions";

const QUERY_KEY = ["admin-outcome-reports"];

const KIND_STYLE: Record<OutcomeReportItem["kind"], string> = {
  attended: "bg-[#e0ffed] text-[#0d8a27] border-[#b6f0c9]",
  no_show: "bg-[#ffe8d6] text-[#9a4a00] border-[#ffd0aa]",
  late_cancel: "bg-[#fff4d6] text-[#9a6700] border-[#f2dda0]",
};

function formatDateTime(iso: string, locale: string) {
  if (!iso) return "";
  return new Date(iso).toLocaleString(locale === "he" ? "he-IL" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * "Treatment outcome reports" in the Pending Approvals hub — Terms §6.2,
 * Agreement §7.2 and §8.2. Each pending report with the booking behind it, and
 * approve / reject with an optional note. A decided report leaves the list at
 * once; the hub's counts and the nav badge are read back afterwards.
 */
export function OutcomeReportsSection() {
  const t = useTranslations("bookingLifecycle.pending");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<{ report: OutcomeReportItem; decision: "approved" | "rejected" } | null>(null);
  const [note, setNote] = useState("");

  const { data: reports = [], isLoading } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: fetchOutcomeReports,
    refetchInterval: 30_000,
  });

  const review = useMutation({
    mutationFn: (args: { bookingId: string; decision: "approved" | "rejected"; note: string }) =>
      reviewOutcomeReport(args.bookingId, args.decision, args.note),
    onMutate: async ({ bookingId }) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const previous = queryClient.getQueryData<OutcomeReportItem[]>(QUERY_KEY);
      queryClient.setQueryData<OutcomeReportItem[]>(QUERY_KEY, (list) =>
        (list ?? []).filter((r) => r.bookingId !== bookingId)
      );
      return { previous };
    },
    onError: (err, _args, context) => {
      console.error("[reviewOutcomeReport]", err);
      if (context?.previous) queryClient.setQueryData(QUERY_KEY, context.previous);
      toast.error(tCommon("error"));
    },
    onSuccess: (result, { decision }, context) => {
      if (!result.success) {
        if (context?.previous) queryClient.setQueryData(QUERY_KEY, context.previous);
        toast.error(result.error);
        return;
      }
      toast.success(decision === "approved" ? t("approvedToast") : t("rejectedToast"));
      setTarget(null);
      setNote("");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ["admin-pending"] });
      queryClient.invalidateQueries({ queryKey: ["admin-pending-count"] });
    },
  });

  const openDecision = (report: OutcomeReportItem, decision: "approved" | "rejected") => {
    setNote("");
    setTarget({ report, decision });
  };

  return (
    <section id="outcome-reports" className="mb-8 scroll-mt-24">
      <div className="mb-3">
        <h2 className="text-[20px] font-semibold text-black">{t("sectionTitle")}</h2>
        <p className="mt-1 text-[14px] text-muted-foreground">{t("sectionSubtitle")}</p>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-6">
          <Spinner />
        </div>
      ) : reports.length === 0 ? (
        <p className="rounded-[12px] border border-border bg-white px-4 py-5 text-[14px] text-muted-foreground">
          {t("sectionEmpty")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {reports.map((r) => (
            <li key={r.bookingId} className="rounded-[12px] border border-border bg-white p-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex rounded-full border px-2.5 py-1 text-[12px] font-medium ${KIND_STYLE[r.kind]}`}
                    >
                      {t(`kind.${r.kind}`)}
                    </span>
                    <span className="text-[12px] text-muted-foreground">
                      {t("orderNumber", { number: r.orderNumber })}
                    </span>
                    {r.qrScannedAt && (
                      <span className="inline-flex rounded-full border border-[#c4b5fd] bg-[#e9deff] px-2.5 py-1 text-[12px] font-medium text-[#5b21b6]">
                        {t("qrScannedSince")}
                      </span>
                    )}
                  </div>
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-[14px] sm:grid-cols-2">
                    <div className="flex gap-1.5">
                      <dt className="text-muted-foreground">{t("therapist")}</dt>
                      <dd className="text-black">
                        <Link
                          href={`/admin/practitioners/${r.practitionerId}`}
                          className="underline-offset-2 hover:underline"
                        >
                          {r.therapistName || "—"}
                        </Link>
                      </dd>
                    </div>
                    <div className="flex gap-1.5">
                      <dt className="text-muted-foreground">{t("patient")}</dt>
                      <dd className="text-black">{r.patientName || "—"}</dd>
                    </div>
                    <div className="flex gap-1.5">
                      <dt className="text-muted-foreground">{t("session")}</dt>
                      <dd className="tabular-nums text-black">
                        {r.scheduledDate} {r.scheduledTime}
                      </dd>
                    </div>
                    <div className="flex gap-1.5">
                      <dt className="text-muted-foreground">{t("reportedAt")}</dt>
                      <dd className="tabular-nums text-black">{formatDateTime(r.reportedAt, locale)}</dd>
                    </div>
                    <div className="flex gap-1.5">
                      <dt className="text-muted-foreground">{t("payment")}</dt>
                      <dd className="text-black">
                        {r.usesPackage ? t("paidWithPackage") : t("price", { price: r.price })}
                      </dd>
                    </div>
                  </dl>
                  {r.note && (
                    <p className="mt-3 rounded-[10px] bg-muted p-3 text-[14px] text-foreground">
                      <span className="font-medium">{t("therapistNote")}</span> {r.note}
                    </p>
                  )}
                  {r.kind === "late_cancel" && r.cancellationReason && (
                    <p className="mt-3 rounded-[10px] bg-muted p-3 text-[14px] text-foreground">
                      <span className="font-medium">{t("patientReason")}</span> {r.cancellationReason}
                    </p>
                  )}
                  <p className="mt-3 text-[13px] text-muted-foreground">{t(`effect.${r.kind}`)}</p>
                </div>
                <div className="flex shrink-0 gap-2 md:flex-col md:w-[140px]">
                  <Button size="sm" className="flex-1" onClick={() => openDecision(r, "approved")}>
                    {t("approve")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex-1 text-destructive"
                    onClick={() => openDecision(r, "rejected")}
                  >
                    {t("reject")}
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {target && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-[480px] rounded-[20px] bg-white p-6 md:p-8"
          >
            <h2 className="mb-2 text-[22px] font-bold text-black">
              {target.decision === "approved" ? t("approveTitle") : t("rejectTitle")}
            </h2>
            <p className="mb-4 text-[14px] text-muted-foreground">
              {t(`${target.decision === "approved" ? "approveBody" : "rejectBody"}.${target.report.kind}`, {
                therapist: target.report.therapistName,
                patient: target.report.patientName,
              })}
            </p>
            <label className="mb-1 block text-[14px] text-black" htmlFor="outcome-review-note">
              {t("noteLabel")}
            </label>
            <textarea
              id="outcome-review-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("notePlaceholder")}
              maxLength={1000}
              className="mb-5 min-h-[80px] w-full resize-none rounded-[10px] border border-border-input px-3 py-2 text-[14px] outline-none focus:border-primary"
            />
            <div className="flex gap-3">
              <Button
                className="flex-1"
                variant={target.decision === "approved" ? "default" : "destructive"}
                disabled={review.isPending}
                onClick={() =>
                  review.mutate({
                    bookingId: target.report.bookingId,
                    decision: target.decision,
                    note,
                  })
                }
              >
                {review.isPending ? (
                  <Spinner size="sm" />
                ) : target.decision === "approved" ? (
                  t("approve")
                ) : (
                  t("reject")
                )}
              </Button>
              <Button variant="outline" className="flex-1" onClick={() => setTarget(null)}>
                {tCommon("cancel")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
