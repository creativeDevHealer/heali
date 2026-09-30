"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { SlidersHorizontal, Search, ChevronDown, Calendar, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { StatusBadge } from "@/components/shared/status-badge";
import { BookingLifecycleBadge } from "@/components/shared/booking-lifecycle-badge";
import { ThreeDotsMenu } from "@/components/shared/three-dots-menu";
import { fetchBookingLifecycleLabels } from "@/app/(admin)/admin/booking-lifecycle-actions";
import { Spinner } from "@/components/ui/spinner";
import {
  fetchAdminTransactions,
  adminCancelBooking,
  adminUpdatePaymentStatus,
  type AdminTransaction,
  type TransactionFilters,
} from "@/app/(admin)/admin/actions";
import { Button } from "@/components/ui/button";

/**
 * The statuses an admin may assign by hand. "tokenized" is deliberately absent:
 * it describes a live CardCom session, not something anyone reconciles to.
 */
/** Must match CANCELABLE_STATUSES on the server, or the menu offers an action that always fails. */
const CANCELABLE_STATUSES = ["requested", "pending_practitioner_approval", "confirmed"];

const ASSIGNABLE_PAYMENT_STATUSES = [
  "pending",
  "charged",
  "failed",
  "refunded",
  "credited",
] as const;

// `value` is matched against the database, so it stays as-is; only the label
// is translated.
const STATUS_OPTIONS = [
  { value: "", labelKey: "filterAllStatuses" },
  { value: "requested", labelKey: "filterStatusRequested" },
  { value: "pending_practitioner_approval", labelKey: "filterStatusPendingApproval" },
  { value: "confirmed", labelKey: "filterStatusConfirmed" },
  { value: "completed", labelKey: "filterStatusCompleted" },
  { value: "canceled", labelKey: "filterStatusCanceled" },
  { value: "declined", labelKey: "filterStatusDeclined" },
];

/** `value` is the stable key stored on the row — see fetchAdminTransactions. */
const TYPE_OPTIONS = [
  { value: "", labelKey: "filterAllTypes" },
  { value: "single", labelKey: "filterTypeSingleSession" },
];

const PAYMENT_OPTIONS = [
  { value: "", labelKey: "filterAllPayments" },
  { value: "charged", labelKey: "filterPaymentPaid" },
  { value: "pending", labelKey: "filterPaymentPending" },
  { value: "refunded", labelKey: "filterPaymentRefunded" },
  { value: "credited", labelKey: "filterPaymentCredited" },
];

function PaymentStatus({ status }: { status: string }) {
  const t = useTranslations("admin.transactions");
  if (status === "charged")
    return <span className="text-[14px] text-green-600">{t("paymentPaid")}</span>;
  // Money that went back to the wallet is neither paid nor unpaid — showing it
  // as "paid" hid every refunded-to-wallet cancellation in the list.
  if (status === "credited")
    return <span className="text-[14px] text-primary">{t("paymentCredited")}</span>;
  if (status === "refunded")
    return <span className="text-[14px] text-orange-500">{t("paymentRefunded")}</span>;
  return <span className="text-[14px] text-destructive">{t("paymentUnpaid")}</span>;
}

function MiniAvatar({ name, src }: { name: string; src: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-black whitespace-nowrap">{name}</span>
      <div className="relative size-[28px] shrink-0 overflow-hidden rounded-full bg-muted/20">
        {src ? (
          <Image src={src} alt={name} fill className="object-cover" />
        ) : (
          <span className="flex size-full items-center justify-center text-[11px] font-medium text-muted-foreground">
            {name.slice(0, 1)}
          </span>
        )}
      </div>
    </div>
  );
}

function selectClass() {
  return "h-[44px] appearance-none rounded-[10px] border border-border-input bg-white pe-9 ps-4 text-[14px] text-foreground outline-none focus:border-primary";
}

export function TransactionsTable({
  initialTransactions,
  domains,
}: {
  initialTransactions: AdminTransaction[];
  domains: { id: string; name: string }[];
}) {
  const t = useTranslations("admin.transactions");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const [rows, setRows] = useState<AdminTransaction[]>(initialTransactions);
  useEffect(() => {
    setRows(initialTransactions);
  }, [initialTransactions]);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<TransactionFilters>({});
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");

  // The two admin actions on a row. Each keeps its own target so opening one
  // cannot leave the other pointing at a stale booking.
  const [cancelTarget, setCancelTarget] = useState<AdminTransaction | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [paymentTarget, setPaymentTarget] = useState<AdminTransaction | null>(null);
  const [paymentValue, setPaymentValue] = useState("");
  const [paymentNote, setPaymentNote] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // Filter popover (payment + date)
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [popPayment, setPopPayment] = useState("");
  const [popDateFrom, setPopDateFrom] = useState("");
  const [popDateTo, setPopDateTo] = useState("");
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) setPopoverOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const load = async (next: TransactionFilters) => {
    setFilters(next);
    setLoading(true);
    const data = await fetchAdminTransactions(next);
    setRows(data);
    setLoading(false);
  };

  const onSelect = (key: keyof TransactionFilters, value: string) =>
    load({ ...filters, [key]: value || undefined });

  const applyPopover = () => {
    load({
      ...filters,
      paymentStatus: popPayment || undefined,
      dateFrom: popDateFrom || undefined,
      dateTo: popDateTo || undefined,
    });
    setPopoverOpen(false);
  };

  /** Patch one row in place; the rest of the table is untouched. */
  const patchRow = (id: string, next: Partial<AdminTransaction>) =>
    setRows((current) => current.map((r) => (r.id === id ? { ...r, ...next } : r)));

  // Both actions can THROW rather than return a result — requireAdmin throws on
  // an expired session, and the CardCom client throws when it is enabled but
  // misconfigured. Without the catch the dialog would sit on a spinner forever
  // with nothing said, which reads as a hang rather than an error.
  const confirmCancel = async () => {
    if (!cancelTarget) return;
    setIsSaving(true);
    try {
      const result = await adminCancelBooking(cancelTarget.id, cancelReason);
      if (!result.success) {
        toast.error(result.error ?? tCommon("error"));
        return;
      }
      patchRow(cancelTarget.id, {
        status: "canceled",
        paymentStatus: result.paymentStatus ?? cancelTarget.paymentStatus,
      });
      toast.success(t("toastSessionCanceled"));
      setCancelTarget(null);
    } catch (err) {
      console.error("[adminCancelBooking]", err);
      toast.error(tCommon("error"));
    } finally {
      setIsSaving(false);
    }
  };

  const confirmPaymentStatus = async () => {
    if (!paymentTarget) return;
    setIsSaving(true);
    try {
      const result = await adminUpdatePaymentStatus(paymentTarget.id, paymentValue, paymentNote);
      if (!result.success) {
        toast.error(result.error ?? tCommon("error"));
        return;
      }
      patchRow(paymentTarget.id, { paymentStatus: result.paymentStatus ?? paymentValue });
      toast.success(t("toastPaymentStatusUpdated"));
      setPaymentTarget(null);
    } catch (err) {
      console.error("[adminUpdatePaymentStatus]", err);
      toast.error(tCommon("error"));
    } finally {
      setIsSaving(false);
    }
  };

  const rowMenu = (row: AdminTransaction) => [
    ...(CANCELABLE_STATUSES.includes(row.status)
      ? [
          {
            label: t("menuCancelSession"),
            onClick: () => {
              setCancelTarget(row);
              setCancelReason("");
            },
            destructive: true,
          },
        ]
      : []),
    {
      label: t("menuUpdatePaymentStatus"),
      onClick: () => {
        setPaymentTarget(row);
        setPaymentValue(row.paymentStatus);
        setPaymentNote("");
      },
    },
    {
      label: t("menuTherapistProfile"),
      onClick: () => router.push(`/admin/practitioners/${row.therapistProfileId}`),
    },
    {
      label: t("menuPatientProfile"),
      onClick: () => router.push(`/admin/patients/${row.patientId}`),
    },
  ];

  const visibleRows = typeFilter ? rows.filter((r) => r.typeOfTreatment === typeFilter) : rows;

  // The lifecycle label beside each session status — expired, late
  // cancellation, cancelled by the therapist, no-show (Terms §5, §6, §10).
  const rowIds = rows.map((r) => r.id);
  const { data: lifecycleLabels = {} } = useQuery({
    queryKey: ["admin-booking-lifecycle", rowIds],
    queryFn: () => fetchBookingLifecycleLabels(rowIds),
    enabled: rowIds.length > 0,
  });

  return (
    <div className="rounded-[16px] border border-border bg-white p-4 md:p-5">
      {/* Filter bar */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        {/* Filter popover trigger */}
        <div className="relative" ref={popoverRef}>
          <button
            type="button"
            onClick={() => setPopoverOpen((o) => !o)}
            className="flex size-[44px] items-center justify-center rounded-[10px] border border-border-input bg-white text-foreground hover:border-primary"
            aria-label={t("filters")}
          >
            <SlidersHorizontal className="size-5" />
          </button>
          {popoverOpen && (
            <div className="absolute top-full z-30 mt-2 w-[300px] rounded-[12px] border border-border bg-white p-4 shadow-xl">
              <p className="mb-4 text-right text-[18px] font-semibold text-black">{t("filters")}</p>
              <div className="relative mb-3">
                <select
                  value={popPayment}
                  onChange={(e) => setPopPayment(e.target.value)}
                  className={`w-full ${selectClass()}`}
                >
                  {PAYMENT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t("showBy", { value: t(o.labelKey) })}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              </div>
              <div className="mb-4 flex flex-col gap-2">
                <label className="text-[12px] text-muted-foreground" htmlFor="txFrom">
                  {t("dateFrom")}
                </label>
                <div className="relative">
                  <input
                    id="txFrom"
                    type="date"
                    value={popDateFrom}
                    onChange={(e) => setPopDateFrom(e.target.value)}
                    className="h-[44px] w-full rounded-[10px] border border-border-input bg-white pe-10 ps-4 text-[14px] text-foreground outline-none focus:border-primary"
                  />
                  <Calendar className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                </div>
                <label className="text-[12px] text-muted-foreground" htmlFor="txTo">
                  {t("dateTo")}
                </label>
                <div className="relative">
                  <input
                    id="txTo"
                    type="date"
                    value={popDateTo}
                    onChange={(e) => setPopDateTo(e.target.value)}
                    className="h-[44px] w-full rounded-[10px] border border-border-input bg-white pe-10 ps-4 text-[14px] text-foreground outline-none focus:border-primary"
                  />
                  <Calendar className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                </div>
              </div>
              <button
                type="button"
                onClick={applyPopover}
                className="h-[44px] w-full rounded-[10px] bg-primary text-[15px] font-medium text-white"
              >
                {tCommon("search")}
              </button>
            </div>
          )}
        </div>

        {/* Status */}
        <div className="relative">
          <select value={filters.status ?? ""} onChange={(e) => onSelect("status", e.target.value)} className={selectClass()}>
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {t("showBy", { value: t(o.labelKey) })}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        </div>

        {/* Type (client-side filter) */}
        <div className="relative">
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={selectClass()}>
            {TYPE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {t("showBy", { value: t(o.labelKey) })}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        </div>

        {/* Category */}
        <div className="relative">
          <select value={filters.domainId ?? ""} onChange={(e) => onSelect("domainId", e.target.value)} className={selectClass()}>
            <option value="">{t("showBy", { value: t("filterAllCategories") })}</option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        </div>

        {/* Free search */}
        <div className="relative min-w-[200px] flex-1">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && load({ ...filters, search: search || undefined })}
            placeholder={t("freeSearchPlaceholder")}
            className="h-[44px] w-full rounded-[10px] border border-border-input bg-white pe-10 ps-4 text-[14px] outline-none focus:border-primary"
          />
          <button
            type="button"
            onClick={() => load({ ...filters, search: search || undefined })}
            className="absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary"
            aria-label={tCommon("search")}
          >
            <Search className="size-4" />
          </button>
        </div>
      </div>

      {/* Table */}
      {loading ? (
        <div className="flex min-h-[200px] items-center justify-center"><Spinner /></div>
      ) : visibleRows.length === 0 ? (
        <div className="py-16 text-center">
          <p className="text-[16px] font-medium text-black">{t("emptyTitle")}</p>
          <p className="mt-1 text-[14px] text-muted-foreground">{t("emptyDescription")}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[14px]">
            <thead>
              <tr className="border-b border-border text-[13px] text-muted-foreground">
                <th className="whitespace-nowrap py-3 pe-4 text-right font-medium">{t("colAmount")}</th>
                <th className="whitespace-nowrap py-3 pe-4 text-right font-medium">{t("colPaymentStatus")}</th>
                <th className="whitespace-nowrap py-3 pe-4 text-right font-medium">{t("colSessionStatus")}</th>
                <th className="whitespace-nowrap py-3 pe-4 text-right font-medium">{t("colSessionType")}</th>
                <th className="whitespace-nowrap py-3 pe-4 text-right font-medium">{t("colSessionDate")}</th>
                <th className="whitespace-nowrap py-3 pe-4 text-right font-medium">{t("colPatient")}</th>
                <th className="whitespace-nowrap py-3 pe-4 text-right font-medium">{t("colTherapist")}</th>
                <th className="whitespace-nowrap py-3 pe-4 text-right font-medium">{t("colCategory")}</th>
                <th className="whitespace-nowrap py-3 pe-4 text-right font-medium">{t("colOrderNumber")}</th>
                <th className="w-[40px] py-3"></th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.id} className="border-b border-border/50 last:border-0">
                  <td className="whitespace-nowrap py-3 pe-4 text-black">₪{row.amount.toLocaleString()}</td>
                  <td className="py-3 pe-4"><PaymentStatus status={row.paymentStatus} /></td>
                  <td className="py-3 pe-4">
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={row.status as "requested" | "confirmed" | "completed" | "canceled" | "declined"} />
                      <BookingLifecycleBadge label={lifecycleLabels[row.id]} />
                    </span>
                  </td>
                  <td className="whitespace-nowrap py-3 pe-4 text-black">
                    {row.typeOfTreatment === "single"
                      ? t("filterTypeSingleSession")
                      : row.typeOfTreatment}
                  </td>
                  <td className="whitespace-nowrap py-3 pe-4 text-black">{row.treatmentDate}</td>
                  <td className="py-3 pe-4"><MiniAvatar name={row.patientName} src={row.patientAvatar} /></td>
                  <td className="py-3 pe-4"><MiniAvatar name={row.therapistName} src={row.therapistAvatar} /></td>
                  <td className="whitespace-nowrap py-3 pe-4 text-[#9f9f9f]">{row.category}</td>
                  <td className="whitespace-nowrap py-3 pe-4 text-black">{row.orderNumber}</td>
                  <td className="py-3"><ThreeDotsMenu items={rowMenu(row)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-[520px] rounded-[20px] bg-white p-6 md:p-8">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-[22px] font-bold text-black">{t("cancelDialogTitle")}</h2>
              <button type="button" onClick={() => setCancelTarget(null)} aria-label={tCommon("close")}>
                <X className="size-5 text-muted-foreground" />
              </button>
            </div>
            <p className="mb-4 text-[14px] text-muted-foreground">
              {t("cancelDialogBody", {
                patient: cancelTarget.patientName,
                therapist: cancelTarget.therapistName,
              })}
            </p>
            {cancelTarget.paymentStatus === "charged" && (
              <p className="mb-4 rounded-[10px] bg-muted p-3 text-[13px] text-foreground">
                {t("cancelDialogRefundNote")}
              </p>
            )}
            <label className="mb-1 block text-[14px] text-black" htmlFor="admin-cancel-reason">
              {t("cancelReasonLabel")}
            </label>
            <textarea
              id="admin-cancel-reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={t("cancelReasonPlaceholder")}
              className="mb-1 min-h-[90px] w-full resize-none rounded-[10px] border border-border-input px-3 py-2 text-[14px] outline-none focus:border-primary"
            />
            <p className="mb-4 text-[13px] text-muted-foreground">{t("cancelReasonHint")}</p>
            <div className="flex gap-3">
              <Button
                onClick={confirmCancel}
                disabled={isSaving || cancelReason.trim().length < 3}
                variant="destructive"
                className="flex-1"
              >
                {isSaving ? <Spinner size="sm" /> : t("cancelDialogConfirm")}
              </Button>
              <Button variant="outline" onClick={() => setCancelTarget(null)} className="flex-1">
                {tCommon("cancel")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {paymentTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-[520px] rounded-[20px] bg-white p-6 md:p-8">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-[22px] font-bold text-black">{t("paymentDialogTitle")}</h2>
              <button type="button" onClick={() => setPaymentTarget(null)} aria-label={tCommon("close")}>
                <X className="size-5 text-muted-foreground" />
              </button>
            </div>
            {/* Said plainly, because the wording is the only thing stopping an
                admin from using this to try to issue a refund. */}
            <p className="mb-4 rounded-[10px] bg-muted p-3 text-[13px] text-foreground">
              {t("paymentDialogBookkeepingNote")}
            </p>
            <label className="mb-1 block text-[14px] text-black" htmlFor="admin-payment-status">
              {t("paymentStatusLabel")}
            </label>
            <div className="relative mb-4">
              <select
                id="admin-payment-status"
                value={paymentValue}
                onChange={(e) => setPaymentValue(e.target.value)}
                className={`w-full ${selectClass()}`}
              >
                {!(ASSIGNABLE_PAYMENT_STATUSES as readonly string[]).includes(
                  paymentTarget.paymentStatus
                ) && (
                  <option value={paymentTarget.paymentStatus} disabled>
                    {t("paymentStatusCurrentUnassignable")}
                  </option>
                )}
                {ASSIGNABLE_PAYMENT_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {t(`paymentStatus.${value}`)}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            </div>
            <label className="mb-1 block text-[14px] text-black" htmlFor="admin-payment-note">
              {t("paymentNoteLabel")}
            </label>
            <input
              id="admin-payment-note"
              value={paymentNote}
              onChange={(e) => setPaymentNote(e.target.value)}
              placeholder={t("paymentNotePlaceholder")}
              className="mb-4 h-[44px] w-full rounded-[10px] border border-border-input px-3 text-[14px] outline-none focus:border-primary"
            />
            <div className="flex gap-3">
              <Button
                onClick={confirmPaymentStatus}
                disabled={isSaving || paymentValue === paymentTarget.paymentStatus}
                className="flex-1"
              >
                {isSaving ? <Spinner size="sm" /> : tCommon("save")}
              </Button>
              <Button variant="outline" onClick={() => setPaymentTarget(null)} className="flex-1">
                {tCommon("cancel")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
