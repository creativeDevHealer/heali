"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Check, Download, Undo2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { downloadBase64, XLSX_MIME } from "@/lib/download";
import {
  exportPayoutsXlsx,
  fetchPayouts,
  setSessionsPaid,
  type PayoutTherapistGroup,
} from "./actions";

const VAT_LABEL_KEYS: Record<PayoutTherapistGroup["vatStatus"], string> = {
  exempt: "vatExempt",
  registered: "vatRegistered",
  unknown: "vatUnknown",
};

/**
 * Payouts — admin requirements, 2026-09 (section 4). Everyone to pay, by the
 * month the treatments were performed; paid session by session; Excel export.
 */
export default function AdminPayoutsPage() {
  const t = useTranslations("adminPanel.payouts");
  const tLegacy = useTranslations("admin.payouts");
  const tc = useTranslations("common");
  const locale = useLocale();
  const numberLocale = locale === "he" ? "he-IL" : "en-GB";
  const queryClient = useQueryClient();
  const money = (n: number) => `₪${n.toLocaleString(numberLocale, { maximumFractionDigits: 2 })}`;
  const monthLabel = (ym: string) =>
    new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(numberLocale, { month: "long", year: "numeric", timeZone: "UTC" });

  const [month, setMonth] = useState("");
  const [includePaid, setIncludePaid] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<{ ids: string[]; paid: boolean; label: string } | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const queryKey = ["admin-payouts", month, includePaid];
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => fetchPayouts({ month, includePaid }),
  });

  const { mutate: markPaid, isPending } = useMutation({
    mutationFn: (args: { ids: string[]; paid: boolean }) => setSessionsPaid(args.ids, args.paid),
    onSuccess: (result, args) => {
      if (result.success) {
        toast.success(args.paid ? t("markedPaid", { count: args.ids.length }) : t("markedUnpaid", { count: args.ids.length }));
        setSelected([]);
        queryClient.invalidateQueries({ queryKey: ["admin-payouts"] });
        queryClient.invalidateQueries({ queryKey: ["admin-finance"] });
      } else toast.error(result.error ?? tc("error"));
      setConfirm(null);
    },
    onError: () => toast.error(tc("error")),
  });

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const file = await exportPayoutsXlsx({ month, includePaid });
      downloadBase64(file.filename, file.base64, XLSX_MIME);
    } catch {
      toast.error(tc("error"));
    } finally {
      setIsExporting(false);
    }
  };

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const unpaidIds = (therapist: PayoutTherapistGroup) =>
    therapist.sessions.filter((s) => !s.paidOutAt).map((s) => s.bookingId);

  const totalOwed = (data?.months ?? []).reduce((s, m) => s + m.owed, 0);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-1">{tLegacy("title")}</h1>
          <p className="text-muted-foreground text-[14px]">
            {t("subtitle", { days: data?.termsDays ?? 40 })}
          </p>
        </div>
        <Button onClick={handleExport} disabled={isExporting || !data || data.months.length === 0} className="gap-2 bg-accent text-black">
          {isExporting ? <Spinner size="sm" /> : <Download className="size-4" />}
          {t("exportExcel")}
        </Button>
      </div>

      {/* Filters */}
      <div className="mb-6 flex flex-wrap items-center gap-4 rounded-[12px] border border-border bg-white p-4">
        <label className="flex items-center gap-2 text-[14px]">
          {t("treatmentMonth")}
          <select
            value={month}
            onChange={(e) => { setMonth(e.target.value); setSelected([]); }}
            className="h-10 rounded-[10px] border border-border-input bg-white px-3 text-[14px]"
          >
            <option value="">{t("allMonths")}</option>
            {(data?.availableMonths ?? []).map((m) => (
              <option key={m} value={m}>{monthLabel(m)}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-[14px]">
          <input type="checkbox" className="size-4 accent-primary" checked={includePaid} onChange={(e) => setIncludePaid(e.target.checked)} />
          {t("includePaid")}
        </label>
        {selected.length > 0 && (
          <Button
            onClick={() => setConfirm({ ids: selected, paid: true, label: t("selectedSessions", { count: selected.length }) })}
            className="gap-2"
          >
            <Check className="size-4" />
            {t("markSelectedPaid", { count: selected.length })}
          </Button>
        )}
        <span className="ms-auto text-[14px] text-muted-foreground">
          {t("totalOwed")}: <strong className="text-primary">{money(totalOwed)}</strong>
        </span>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-20"><Spinner /></div>
      ) : isError || !data ? (
        <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3">
          <p className="text-[15px] text-muted-foreground">{tLegacy("loadError")}</p>
          <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{tLegacy("retry")}</Button>
        </div>
      ) : data.months.length === 0 ? (
        <div className="rounded-[12px] border border-border bg-white py-12 text-center text-muted-foreground">
          <Wallet className="size-10 mx-auto mb-3 text-muted-foreground/50" />
          <p>{tLegacy("empty")}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {data.months.map((group) => (
            <section key={group.month}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[20px] font-semibold text-black">
                  {t("monthHeading", { month: monthLabel(group.month) })}
                </h2>
                <span className="text-[14px] text-muted-foreground">
                  {t("owed")}: <strong className="text-black">{money(group.owed)}</strong>
                  {group.paid > 0 && <> · {t("paid")}: {money(group.paid)}</>}
                </span>
              </div>

              <div className="flex flex-col gap-4">
                {group.therapists.map((therapist) => {
                  const hasBank = Boolean(therapist.bankAccountNumber && therapist.bankBranchNumber && (therapist.bankNumber || therapist.bankName));
                  const open = unpaidIds(therapist);
                  return (
                    <div key={therapist.practitionerId} className="rounded-[12px] border border-border bg-white p-5">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h3 className="flex flex-wrap items-center gap-2 text-[17px] font-semibold text-black">
                            {therapist.practitionerName}
                            <span
                              className={cn(
                                "rounded-full px-2.5 py-0.5 text-[12px] font-normal",
                                therapist.vatStatus === "unknown" ? "bg-[#FFF4D6] text-[#9A6700]" : "bg-[#f4f7f7] text-foreground"
                              )}
                            >
                              {t(VAT_LABEL_KEYS[therapist.vatStatus])}
                            </span>
                          </h3>
                          {therapist.vatStatus === "unknown" && (
                            <p className="text-[13px] text-[#9A6700]">{t("vatUnknownHint")}</p>
                          )}
                          {hasBank ? (
                            <p className="text-[13px] text-muted-foreground" dir="ltr">
                              {[therapist.bankName || therapist.bankNumber, therapist.bankBranchNumber, therapist.bankAccountNumber].filter(Boolean).join(" · ")}
                            </p>
                          ) : (
                            <p className="text-[13px] text-destructive">{tLegacy("bankDetailsMissing")}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-[20px] font-bold text-primary">{money(therapist.owed)}</span>
                          <Button
                            disabled={open.length === 0 || isPending}
                            onClick={() => setConfirm({ ids: open, paid: true, label: therapist.practitionerName })}
                            className="gap-2 bg-accent text-black"
                          >
                            <Check className="size-4" />
                            {t("markTherapistPaid")}
                          </Button>
                        </div>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[720px] text-[14px]">
                          <thead>
                            <tr className="border-b border-border text-[13px] text-muted-foreground">
                              <th className="w-8 py-2" />
                              <th className="py-2 text-start font-medium">{t("colDate")}</th>
                              <th className="py-2 text-start font-medium">{t("colPatient")}</th>
                              <th className="py-2 text-start font-medium">{t("colTreatment")}</th>
                              <th className="py-2 text-start font-medium">{t("colPrice")}</th>
                              <th className="py-2 text-start font-medium">{t("colCommission")}</th>
                              <th className="py-2 text-start font-medium">{t("colPayout")}</th>
                              <th className="py-2 text-start font-medium">{t("colDue")}</th>
                              <th className="py-2 text-start font-medium">{t("colStatus")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {therapist.sessions.map((s) => (
                              <tr key={s.bookingId} className="border-b border-border/50 last:border-0">
                                <td className="py-2">
                                  {!s.paidOutAt && (
                                    <input
                                      type="checkbox"
                                      aria-label={s.scheduledDate}
                                      className="size-4 accent-primary"
                                      checked={selected.includes(s.bookingId)}
                                      onChange={() => toggle(s.bookingId)}
                                    />
                                  )}
                                </td>
                                <td className="py-2 tabular-nums text-black">{s.scheduledDate}</td>
                                <td className="py-2 text-black">{s.patientName}</td>
                                <td className="py-2 text-muted-foreground">
                                  {s.domainName}
                                  {s.paidWithPackage && <span className="ms-1 text-[12px]">({t("fromPackage")})</span>}
                                </td>
                                <td className="py-2 tabular-nums text-muted-foreground">{money(s.price)}</td>
                                <td className="py-2 tabular-nums text-muted-foreground">
                                  {s.paidWithPackage ? "—" : money(s.commission)}
                                </td>
                                <td className="py-2 tabular-nums font-medium text-black">
                                  {money(s.payout)}
                                  {s.vat > 0 && (
                                    <span className="block text-[12px] font-normal text-muted-foreground">
                                      {t("includesVat", { amount: money(s.vat) })}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 tabular-nums text-muted-foreground">{s.dueDate}</td>
                                <td className="py-2">
                                  {s.paidOutAt ? (
                                    <span className="inline-flex items-center gap-2">
                                      <span className="rounded-full bg-[#e0ffed] px-2.5 py-0.5 text-[12px] text-[#0d8a27]">
                                        {t("paidOn", { date: s.paidOutAt.slice(0, 10) })}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setConfirm({ ids: [s.bookingId], paid: false, label: s.scheduledDate })}
                                        className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground"
                                      >
                                        <Undo2 className="size-3" />
                                        {t("undo")}
                                      </button>
                                    </span>
                                  ) : (
                                    <span className={cn("rounded-full px-2.5 py-0.5 text-[12px]", s.dueDate < new Date().toISOString().slice(0, 10) ? "bg-[#FFF4D6] text-[#9A6700]" : "bg-[#f4f7f7] text-foreground")}>
                                      {t("unpaid")}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(next) => !next && setConfirm(null)}
        title={confirm?.paid ? t("confirmPaidTitle") : t("confirmUnpaidTitle")}
        description={confirm ? t(confirm.paid ? "confirmPaidBody" : "confirmUnpaidBody", { count: confirm.ids.length, label: confirm.label }) : ""}
        confirmLabel={confirm?.paid ? t("markPaid") : t("undo")}
        onConfirm={() => confirm && markPaid({ ids: confirm.ids, paid: confirm.paid })}
        destructive={confirm ? !confirm.paid : false}
      />
    </div>
  );
}
