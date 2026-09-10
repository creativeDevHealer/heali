"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { AlertCircle, Download, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { formatIsoDate, formatPeriodLabel } from "@/lib/income/period";
import {
  fetchIncome,
  saveBusinessNumber,
  approveInvoice,
  type InvoiceStatus,
} from "./actions";

/** Keys are the persisted `vat_status` values; the label comes from the catalog. */
const VAT_LABEL_KEYS: Record<string, string> = {
  exempt: "vatExempt",
  registered: "vatRegistered",
  company: "vatCompany",
};

/** T65 — read-only, driven entirely by where the invoice is in the flow. */
const INVOICE_STATUS: Record<InvoiceStatus, { labelKey: string; className: string }> = {
  draft: { labelKey: "statusDraft", className: "bg-[#f1f5f4] text-[#4a6260]" },
  pending_approval: { labelKey: "statusPendingApproval", className: "bg-[#fff4d6] text-[#8a5d00]" },
  approved: { labelKey: "statusApproved", className: "bg-[#e0ffed] text-[#0d8a27]" },
};

export default function IncomePage() {
  const t = useTranslations("practitioner.income");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [businessNumber, setBusinessNumber] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["practitioner-income"],
    queryFn: fetchIncome,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["practitioner-income"] });

  const { mutate: saveNumber, isPending: isSavingNumber } = useMutation({
    mutationFn: () => saveBusinessNumber(businessNumber ?? ""),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("businessNumberSaved"));
        setBusinessNumber(null);
        refresh();
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  const { mutate: approve, isPending: isApproving } = useMutation({
    mutationFn: approveInvoice,
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("invoiceApprovedAndSent"));
        refresh();
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <Spinner />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-[12px] border border-border bg-white py-12 text-center text-muted-foreground">
        {t("therapistsOnly")}
      </div>
    );
  }

  // Editing state is null until the therapist types, so a background refetch
  // never overwrites what they're in the middle of entering.
  const numberValue = businessNumber ?? data.businessNumber;
  const hasBusinessNumber = data.businessNumber.length > 0;
  const status = INVOICE_STATUS[data.invoiceStatus];
  const canSubmit =
    hasBusinessNumber && data.bankComplete && data.sessions.length > 0 &&
    data.invoiceStatus === "draft";

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] font-semibold text-foreground md:text-[34px]">{t("title")}</h1>
        {/* T58 — say what the page is for and what makes a session payable */}
        <p className="mt-1 max-w-[70ch] text-[15px] text-muted-foreground">{t("intro")}</p>
      </div>

      {/* T59 — persistent inline settings row, not a modal */}
      <div className="flex flex-col gap-3 rounded-[14px] border border-border bg-white p-5">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-[220px] flex-1">
            <label htmlFor="businessNumber" className="mb-1.5 block text-[14px] text-foreground">
              {t("businessNumberLabel")}
            </label>
            <Input
              id="businessNumber"
              inputMode="numeric"
              value={numberValue}
              onChange={(e) => setBusinessNumber(e.target.value.replace(/\D/g, ""))}
              placeholder={t("businessNumberPlaceholder")}
            />
          </div>
          <Button
            disabled={isSavingNumber || numberValue === data.businessNumber}
            onClick={() => saveNumber()}
            className="mb-[1px]"
          >
            {tCommon("save")}
          </Button>
          <div className="min-w-[160px]">
            <span className="mb-1.5 block text-[14px] text-foreground">{t("vatStatusLabel")}</span>
            <p className="flex h-12 items-center text-[15px] text-muted-foreground">
              {VAT_LABEL_KEYS[data.vatStatus] ? t(VAT_LABEL_KEYS[data.vatStatus]) : t("vatNotSet")}
              {!data.vatStatus && (
                <Link href="/profile" className="ms-2 text-primary hover:underline">
                  {t("setInProfile")}
                </Link>
              )}
            </p>
          </div>
        </div>

        {!hasBusinessNumber && (
          <p className="flex items-center gap-2 rounded-[10px] bg-[#fff6e5] p-3 text-[14px] text-[#7a5200]">
            <AlertCircle className="size-4 shrink-0" />
            {t("businessNumberRequired")}
          </p>
        )}
      </div>

      {/* T60 — the period depends on today's date */}
      <div>
        <h2 className="text-[20px] font-medium text-foreground">
          {t("currentPeriod", { period: formatPeriodLabel(data.period, locale) })}
        </h2>
        {data.isApprovalWindow && (
          <p className="mt-1 text-[14px] text-muted-foreground">
            {t("approvalDeadline", { date: formatIsoDate(data.approvalDeadline) })}
          </p>
        )}
      </div>

      {/* T61 */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-[14px] border border-border bg-white p-5">
          <p className="text-[32px] font-semibold tabular-nums text-foreground">
            {data.sessions.length}
          </p>
          <p className="mt-1 text-[14px] text-muted-foreground">{t("qrVerifiedSessions")}</p>
        </div>
        <div className="rounded-[14px] border border-border bg-white p-5">
          <p className="text-[32px] font-semibold tabular-nums text-foreground">
            ₪{data.totalAmount}
          </p>
          <p className="mt-1 text-[14px] text-muted-foreground">{t("totalDue")}</p>
        </div>
      </div>
      <p className="-mt-2 text-[13px] text-muted-foreground">
        {t("payoutRuleNote", { percent: data.commissionPercent, amount: data.packageSessionPayout })}
      </p>

      {/* T62 */}
      <section className="rounded-[14px] border border-border bg-white">
        <h2 className="border-b border-border px-5 py-4 text-[18px] font-medium text-foreground">
          {t("qrVerifiedSessions")}
        </h2>
        {data.sessions.length === 0 ? (
          <p className="px-5 py-10 text-center text-[14px] text-muted-foreground">
            {t("noSessionsThisPeriod")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-[15px]">
              <thead>
                <tr className="border-b border-border text-[14px] text-muted-foreground">
                  <th className="px-5 py-3 text-start font-normal">{t("colDate")}</th>
                  <th className="px-5 py-3 text-start font-normal">{t("colPatient")}</th>
                  <th className="px-5 py-3 text-start font-normal">{t("colTreatmentType")}</th>
                  <th className="px-5 py-3 text-start font-normal">{t("colSessionPrice")}</th>
                  <th className="px-5 py-3 text-start font-normal">{t("colAmount")}</th>
                  <th className="px-5 py-3 text-start font-normal">{t("colStatus")}</th>
                </tr>
              </thead>
              <tbody>
                {data.sessions.map((session) => (
                  <tr key={session.id} className="border-b border-border/50 last:border-0">
                    <td className="px-5 py-3 tabular-nums text-muted-foreground">
                      {formatIsoDate(session.date)}
                    </td>
                    <td className="px-5 py-3 text-foreground">{session.patientName}</td>
                    <td className="px-5 py-3 text-muted-foreground">
                      {session.treatmentType}
                      {session.fromPackage && (
                        <span className="ms-1 text-[12px]">({t("sessionFromPackage")})</span>
                      )}
                    </td>
                    <td className="px-5 py-3 tabular-nums text-muted-foreground">₪{session.price}</td>
                    <td className="px-5 py-3 tabular-nums text-foreground">₪{session.amount}</td>
                    <td className="px-5 py-3">
                      <span className="rounded-full bg-[#e0ffed] px-2.5 py-0.5 text-[12px] font-medium text-[#0d8a27]">
                        {t("qrVerified")}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* T64–T69 — the invoice block */}
      <section className="flex flex-col gap-4 rounded-[14px] border border-border bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-medium text-foreground">{t("invoiceForApproval")}</h2>
            <p className="text-[13px] text-muted-foreground">{t("autoGenerated")}</p>
          </div>
          <span
            className={cn("rounded-full px-3 py-1 text-[13px] font-medium", status.className)}
          >
            {t(status.labelKey)}
          </span>
        </div>

        {/* T66 — three read-only fields */}
        <dl className="grid gap-4 sm:grid-cols-3">
          <Field
            label={t("colPeriod")}
            value={`${formatIsoDate(data.period.start)} – ${formatIsoDate(data.period.end)}`}
          />
          <Field label={t("sessionCount")} value={String(data.sessions.length)} />
          <Field label={t("colAmount")} value={`₪${data.totalAmount}`} />
        </dl>

        {!data.bankComplete && (
          <p className="flex items-center gap-2 rounded-[10px] bg-[#fff6e5] p-3 text-[14px] text-[#7a5200]">
            <AlertCircle className="size-4 shrink-0" />
            {t("bankDetailsRequired")}
            <Link href="/profile" className="text-primary hover:underline">
              {t("toProfile")}
            </Link>
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          {/* T67 — full document preview before approving */}
          <Link
            href="/income/invoice"
            target="_blank"
            className="flex h-[48px] items-center gap-2 rounded-[10px] bg-[#f4f7f7] px-5 text-[15px] text-foreground transition-colors hover:bg-[#e8eeee]"
          >
            <FileText className="size-4" />
            {t("preview")}
          </Link>

          {/* T68 — replaced by a download once it's been sent */}
          {data.invoiceStatus === "draft" ? (
            <Button disabled={!canSubmit || isApproving} onClick={() => approve()}>
              {isApproving ? (
                <Spinner size="sm" className="border-white/30 border-t-white" />
              ) : (
                t("approveAndSend")
              )}
            </Button>
          ) : (
            <Link
              href="/income/invoice"
              target="_blank"
              className="flex h-[48px] items-center gap-2 rounded-[10px] bg-primary px-5 text-[15px] font-medium text-white transition-colors hover:bg-primary/90"
            >
              <Download className="size-4" />
              {t("downloadPdf")}
            </Link>
          )}
        </div>
      </section>

      {/* T69 */}
      <section className="rounded-[14px] border border-border bg-white">
        <h2 className="border-b border-border px-5 py-4 text-[18px] font-medium text-foreground">
          {t("paymentHistory")}
        </h2>
        {data.history.length === 0 ? (
          <p className="px-5 py-10 text-center text-[14px] text-muted-foreground">
            {t("noPreviousPeriods")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-[15px]">
              <thead>
                <tr className="border-b border-border text-[14px] text-muted-foreground">
                  <th className="px-5 py-3 text-start font-normal">{t("colPeriod")}</th>
                  <th className="px-5 py-3 text-start font-normal">{t("colVerifiedSessions")}</th>
                  <th className="px-5 py-3 text-start font-normal">{t("colAmount")}</th>
                  <th className="px-5 py-3 text-start font-normal">{t("colStatus")}</th>
                </tr>
              </thead>
              <tbody>
                {data.history.map((row) => (
                  <tr key={row.id} className="border-b border-border/50 last:border-0">
                    <td className="px-5 py-3 tabular-nums text-muted-foreground">
                      {formatIsoDate(row.period.start)} – {formatIsoDate(row.period.end)}
                    </td>
                    <td className="px-5 py-3 tabular-nums text-foreground">{row.sessions}</td>
                    <td className="px-5 py-3 tabular-nums text-foreground">₪{row.amount}</td>
                    <td className="px-5 py-3">
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                          INVOICE_STATUS[row.status].className
                        )}
                      >
                        {row.paidAt ? t("statusPaid") : t(INVOICE_STATUS[row.status].labelKey)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[10px] bg-[#fafafa] p-4">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-[16px] font-medium tabular-nums text-foreground">{value}</dd>
    </div>
  );
}
