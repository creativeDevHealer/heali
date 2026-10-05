"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Check, Lock, Search, Unlock } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { BookingLifecycleBadge } from "@/components/shared/booking-lifecycle-badge";
import { fetchBookingLifecycleLabels } from "../booking-lifecycle-actions";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { cn } from "@/lib/utils";
import type { Locale } from "@/i18n/request";
import { fetchAdminTreatments, type AdminTreatmentRow, type TreatmentPayoutState } from "./actions";
import { releasePayoutHold, setPayoutHold, setSessionsPaid } from "../payouts/actions";
import { ReasonDialog } from "../payouts/payout-dialogs";

// #76 — the statuses admin must be able to filter by. Keys match what
// deriveBookingStatus() returns, so "pending_approval" (not the raw
// "pending_practitioner_approval") and "verified" for QR-scanned sessions.
const STATUS_TAB_KEYS = [
  "all",
  "pending_approval",
  "confirmed",
  "completed",
  "verified",
  "canceled",
  "declined",
] as const;
type StatusTabKey = (typeof STATUS_TAB_KEYS)[number];

const PAYOUT_FILTERS: ("" | TreatmentPayoutState)[] = ["", "owed", "held", "paid", "none"];

const PAYOUT_BADGE: Record<TreatmentPayoutState, string> = {
  paid: "bg-[#e0ffed] text-[#0d8a27]",
  owed: "bg-[#e0ecff] text-[#1e40af]",
  held: "bg-[#FFF4D6] text-[#9A6700]",
  none: "bg-[#f4f7f7] text-muted-foreground",
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export default function AdminTreatmentsPage() {
  const t = useTranslations("admin");
  const tp = useTranslations("adminPlus");
  const tc = useTranslations("common");
  const locale = useLocale() as Locale;
  const numberLocale = locale === "he" ? "he-IL" : "en-GB";
  const money = (n: number) => `₪${n.toLocaleString(numberLocale, { maximumFractionDigits: 2 })}`;
  const monthLabel = (ym: string) =>
    new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(numberLocale, { month: "long", year: "numeric", timeZone: "UTC" });
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [domainFilter, setDomainFilter] = useState<string>("");
  const [dateFrom, setDateFrom] = useState<string>("");
  const [dateTo, setDateTo] = useState<string>("");
  const [monthFilter, setMonthFilter] = useState<string>("");
  const [payoutFilter, setPayoutFilter] = useState<"" | TreatmentPayoutState>("");
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null);
  const [holdTarget, setHoldTarget] = useState<AdminTreatmentRow | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<AdminTreatmentRow | null>(null);

  // The treatment-type column is resolved per locale, so the cache entry
  // belongs to the locale it was fetched in.
  const queryKey = ["admin-treatments", locale];
  const { data: bookings = [], isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: fetchAdminTreatments,
  });

  // The lifecycle label beside each status — expired, late cancellation,
  // cancelled by the therapist, no-show (Terms §5, §6, §10). Read for the loaded
  // rows once they're in; a row without one simply shows its status.
  const bookingIds = bookings.map((b) => b.id);
  const { data: lifecycleLabels = {} } = useQuery({
    queryKey: ["admin-booking-lifecycle", bookingIds],
    queryFn: () => fetchBookingLifecycleLabels(bookingIds),
    enabled: bookingIds.length > 0,
  });

  // Distinct domains for the dropdown — derived from the loaded set so it
  // only shows domains that actually have bookings.
  const domainOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const b of bookings) if (b.domainId && b.domain) seen.set(b.domainId, b.domain);
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [bookings]);

  const monthOptions = useMemo(
    () => [...new Set(bookings.map((b) => b.scheduledDate.slice(0, 7)))].sort((a, b) => b.localeCompare(a)),
    [bookings]
  );

  const filtered = useMemo(() => {
    return bookings.filter((b) => {
      if (search) {
        const s = search.toLowerCase();
        if (!b.patientName.toLowerCase().includes(s) && !b.practitionerName.toLowerCase().includes(s)) return false;
      }
      if (statusFilter !== "all" && b.status !== statusFilter) return false;
      if (domainFilter && b.domainId !== domainFilter) return false;
      if (dateFrom && b.scheduledDate < dateFrom) return false;
      if (dateTo && b.scheduledDate > dateTo) return false;
      if (monthFilter && !b.scheduledDate.startsWith(monthFilter)) return false;
      if (payoutFilter && b.payoutState !== payoutFilter) return false;
      return true;
    });
  }, [bookings, search, statusFilter, domainFilter, dateFrom, dateTo, monthFilter, payoutFilter]);

  const clearFilters = () => {
    setSearch("");
    setStatusFilter("all");
    setDomainFilter("");
    setDateFrom("");
    setDateTo("");
    setMonthFilter("");
    setPayoutFilter("");
    setSelected([]);
  };

  const hasActiveFilters =
    !!search || statusFilter !== "all" || !!domainFilter || !!dateFrom || !!dateTo || !!monthFilter || !!payoutFilter;

  // Live totals across the filtered set
  const total = filtered.length;
  const totalRevenue = filtered.reduce((s, b) => s + b.price, 0);

  // Client notes 2026-09-28 §1 — payment is approved for many sessions at once.
  const payableVisible = filtered.filter((b) => b.payoutState === "owed").map((b) => b.id);
  const allVisibleSelected = payableVisible.length > 0 && payableVisible.every((id) => selected.includes(id));
  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const toggleVisible = () =>
    setSelected((prev) =>
      allVisibleSelected ? prev.filter((id) => !payableVisible.includes(id)) : [...new Set([...prev, ...payableVisible])]
    );
  const sumOf = (ids: string[]) =>
    round2(bookings.filter((b) => ids.includes(b.id) && b.payoutState === "owed").reduce((s, b) => s + b.payout, 0));

  const patchRows = (ids: Set<string>, patch: (row: AdminTreatmentRow) => AdminTreatmentRow) =>
    queryClient.setQueryData<AdminTreatmentRow[]>(queryKey, (rows) =>
      rows?.map((r) => (ids.has(r.id) ? patch(r) : r))
    );
  const snapshot = async () => {
    await queryClient.cancelQueries({ queryKey });
    return { previous: queryClient.getQueryData<AdminTreatmentRow[]>(queryKey) };
  };
  const rollback = (ctx?: { previous?: AdminTreatmentRow[] }) => {
    if (ctx?.previous) queryClient.setQueryData(queryKey, ctx.previous);
  };
  /** The payouts screen shows the same sessions; this list is already current. */
  const touchOtherViews = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-payouts"] });
    queryClient.invalidateQueries({ queryKey: ["admin-finance"] });
  };

  const { mutate: approve, isPending: isApproving } = useMutation({
    mutationFn: (ids: string[]) => setSessionsPaid(ids, true),
    onMutate: async (ids) => {
      const ctx = await snapshot();
      const at = new Date().toISOString();
      patchRows(new Set(ids), (r) => (r.payoutState === "owed" ? { ...r, payoutState: "paid", paidOutAt: at } : r));
      setSelected([]);
      setConfirmIds(null);
      return ctx;
    },
    onSuccess: (result, ids, ctx) => {
      if (!result.success) {
        rollback(ctx);
        toast.error(result.error ?? tc("error"));
        return;
      }
      const count = result.updated ?? ids.length;
      toast.success(
        result.deducted
          ? tp("payouts.markedPaidWithOffsets", { count, amount: money(result.deducted) })
          : tp("treatments.approvedToast", { count })
      );
      if (result.skipped) toast.message(tp("payouts.skipped", { count: result.skipped }));
      touchOtherViews();
    },
    onError: (_err, _ids, ctx) => {
      rollback(ctx);
      toast.error(tc("error"));
    },
  });

  const { mutate: hold, isPending: isHolding } = useMutation({
    mutationFn: (args: { id: string; reason: string }) => setPayoutHold(args.id, args.reason),
    onMutate: async (args) => {
      const ctx = await snapshot();
      patchRows(new Set([args.id]), (r) => ({ ...r, payoutState: "held", holdReason: args.reason }));
      setSelected((prev) => prev.filter((id) => id !== args.id));
      setHoldTarget(null);
      return ctx;
    },
    onSuccess: (result, _args, ctx) => {
      if (!result.success) {
        rollback(ctx);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(tp("holds.heldToast"));
      touchOtherViews();
    },
    onError: (_err, _args, ctx) => {
      rollback(ctx);
      toast.error(tc("error"));
    },
  });

  const { mutate: release, isPending: isReleasing } = useMutation({
    mutationFn: (row: AdminTreatmentRow) => releasePayoutHold(row.id),
    onMutate: async (row) => {
      const ctx = await snapshot();
      // Whether it becomes payable depends on the eligibility rule; the payout
      // amount is only non-zero for a session that is earned.
      patchRows(new Set([row.id]), (r) => ({ ...r, payoutState: r.payout > 0 ? "owed" : "none", holdReason: null }));
      setReleaseTarget(null);
      return ctx;
    },
    onSuccess: (result, _row, ctx) => {
      if (!result.success) {
        rollback(ctx);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(tp("holds.releasedToast"));
      touchOtherViews();
    },
    onError: (_err, _row, ctx) => {
      rollback(ctx);
      toast.error(tc("error"));
    },
  });

  const statusTabLabels: Record<StatusTabKey, string> = {
    all: tc("all"),
    pending_approval: t("treatments.tabPendingApproval"),
    confirmed: t("treatments.tabConfirmed"),
    completed: t("treatments.tabCompleted"),
    verified: t("treatments.tabVerified"),
    canceled: t("treatments.tabCanceled"),
    declined: t("treatments.tabDeclined"),
  };

  if (isError)
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("treatments.loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
      </div>
    );

  return (
    <div>
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-6">{t("treatments.title")}</h1>

      {/* Status tabs */}
      <div className="flex flex-wrap gap-2 mb-4">
        {STATUS_TAB_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatusFilter(key)}
            className={`px-4 py-2 rounded-full text-[14px] transition-colors ${
              statusFilter === key ? "bg-primary text-white" : "bg-white border border-border text-black hover:bg-muted/5"
            }`}
          >
            {statusTabLabels[key]}
          </button>
        ))}
      </div>

      {/* Filter row */}
      <div className="flex flex-wrap items-end gap-3 mb-6">
        <div className="relative w-full max-w-[280px]">
          <Search className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("treatments.searchPlaceholder")}
            className="ps-10 h-[44px]"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[12px] text-muted-foreground">{t("treatments.domainLabel")}</label>
          <select
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
            className="h-[44px] rounded-[10px] border border-border-input bg-white px-3 text-[14px] min-w-[160px]"
          >
            <option value="">{t("treatments.allDomains")}</option>
            {domainOptions.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[12px] text-muted-foreground">{tp("treatments.monthLabel")}</label>
          <select
            value={monthFilter}
            onChange={(e) => { setMonthFilter(e.target.value); setSelected([]); }}
            className="h-[44px] rounded-[10px] border border-border-input bg-white px-3 text-[14px] min-w-[150px]"
          >
            <option value="">{tp("treatments.allMonths")}</option>
            {monthOptions.map((m) => (
              <option key={m} value={m}>{monthLabel(m)}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[12px] text-muted-foreground">{tp("treatments.payoutLabel")}</label>
          <select
            value={payoutFilter}
            onChange={(e) => setPayoutFilter(e.target.value as "" | TreatmentPayoutState)}
            className="h-[44px] rounded-[10px] border border-border-input bg-white px-3 text-[14px] min-w-[140px]"
          >
            {PAYOUT_FILTERS.map((value) => (
              <option key={value || "all"} value={value}>
                {value ? tp(`payoutState.${value}`) : tc("all")}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[12px] text-muted-foreground">{t("treatments.dateFrom")}</label>
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-[44px]" />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-[12px] text-muted-foreground">{t("treatments.dateTo")}</label>
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-[44px]" />
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="text-[14px] text-primary hover:underline"
          >
            {t("treatments.clearFilters")}
          </button>
        )}
      </div>

      {/* Live totals */}
      {!isLoading && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mb-6">
          <div className="rounded-[12px] border border-border bg-white p-4">
            <p className="text-[13px] text-muted-foreground">{t("treatments.totalFiltered")}</p>
            <p className="text-[22px] font-bold text-black">{total}</p>
          </div>
          <div className="rounded-[12px] border border-border bg-white p-4">
            <p className="text-[13px] text-muted-foreground">{t("treatments.totalRevenue")}</p>
            <p className="text-[22px] font-bold text-black">₪{totalRevenue.toLocaleString(numberLocale)}</p>
          </div>
          <div className="rounded-[12px] border border-border bg-white p-4">
            <p className="text-[13px] text-muted-foreground">{tp("treatments.payableTotal")}</p>
            <p className="text-[22px] font-bold text-primary">{money(sumOf(payableVisible))}</p>
          </div>
        </div>
      )}

      {/* Client notes 2026-09-28 §1 — select, then approve in one click. */}
      {!isLoading && payableVisible.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[12px] border border-border bg-white p-3">
          <label className="flex items-center gap-2 text-[14px]">
            <input type="checkbox" className="size-4 accent-primary" checked={allVisibleSelected} onChange={toggleVisible} />
            {monthFilter
              ? tp("payouts.selectMonth", { month: monthLabel(monthFilter), count: payableVisible.length })
              : tp("treatments.selectVisible", { count: payableVisible.length })}
          </label>
          {selected.length > 0 && (
            <Button disabled={isApproving} onClick={() => setConfirmIds(selected)} className="gap-2">
              <Check className="size-4" />
              {tp("payouts.approveSelected", { count: selected.length, total: money(sumOf(selected)) })}
            </Button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-20"><Spinner /></div>
      ) : filtered.length === 0 ? (
        <div className="rounded-[12px] border border-border bg-white py-12 text-center text-muted-foreground">
          {hasActiveFilters ? t("treatments.emptyFiltered") : t("treatments.empty")}
        </div>
      ) : (
        <div className="rounded-[12px] border border-border bg-white overflow-x-auto">
          <table className="w-full text-[14px]">
            <thead><tr className="border-b border-border text-[13px] text-muted-foreground">
              <th className="w-10 py-3 ps-4" />
              <th className="text-right py-3 px-4 font-medium">{t("treatments.colPatient")}</th>
              <th className="text-right py-3 px-4 font-medium">{t("treatments.colPractitioner")}</th>
              <th className="text-right py-3 px-4 font-medium">{t("treatments.colType")}</th>
              <th className="text-right py-3 px-4 font-medium">{t("treatments.colDate")}</th>
              <th className="text-right py-3 px-4 font-medium">{t("treatments.colStatus")}</th>
              <th className="text-right py-3 px-4 font-medium">{t("treatments.colAmount")}</th>
              <th className="text-right py-3 px-4 font-medium">{tp("treatments.colPayout")}</th>
            </tr></thead>
            <tbody>
              {filtered.map((b) => (
                <tr key={b.id} className="border-b border-border/50 last:border-0">
                  <td className="py-3 ps-4">
                    {b.payoutState === "owed" && (
                      <input
                        type="checkbox"
                        aria-label={`${b.patientName} ${b.scheduledDate}`}
                        className="size-4 accent-primary"
                        checked={selected.includes(b.id)}
                        onChange={() => toggle(b.id)}
                      />
                    )}
                  </td>
                  <td className="py-3 px-4 text-black">{b.patientName}</td>
                  <td className="py-3 px-4 text-black">{b.practitionerName}</td>
                  <td className="py-3 px-4 text-muted-foreground">{b.domain}</td>
                  <td className="py-3 px-4 text-muted-foreground">{b.scheduledDate}</td>
                  <td className="py-3 px-4">
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={b.status as "requested" | "confirmed" | "completed" | "canceled" | "declined"} />
                      <BookingLifecycleBadge label={lifecycleLabels[b.id]} />
                    </span>
                  </td>
                  <td className="py-3 px-4 text-black">₪{b.price}</td>
                  <td className="py-3 px-4">
                    <div className="flex flex-col items-start gap-1">
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <span className={cn("rounded-full px-2.5 py-0.5 text-[12px]", PAYOUT_BADGE[b.payoutState])}>
                          {b.payoutState === "paid" && b.paidOutAt
                            ? tp("treatments.paidOn", { date: b.paidOutAt.slice(0, 10) })
                            : tp(`payoutState.${b.payoutState}`)}
                        </span>
                        {b.payoutState === "owed" && (
                          <span className="tabular-nums text-[12px] text-muted-foreground">{money(b.payout)}</span>
                        )}
                        {b.payoutState === "held" ? (
                          <button
                            type="button"
                            disabled={isReleasing}
                            onClick={() => setReleaseTarget(b)}
                            className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground"
                          >
                            <Unlock className="size-3" />
                            {tp("holds.release")}
                          </button>
                        ) : b.payoutState !== "paid" ? (
                          <button
                            type="button"
                            disabled={isHolding}
                            onClick={() => setHoldTarget(b)}
                            className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground"
                          >
                            <Lock className="size-3" />
                            {tp("holds.hold")}
                          </button>
                        ) : null}
                      </span>
                      {b.payoutState === "held" && b.holdReason && (
                        <span className="max-w-[220px] text-[12px] text-muted-foreground">{b.holdReason}</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={!!confirmIds}
        onOpenChange={(next) => !next && setConfirmIds(null)}
        title={tp("payouts.confirmTitle")}
        description={
          confirmIds
            ? `${tp("payouts.confirmBody", {
                count: bookings.filter((b) => confirmIds.includes(b.id) && b.payoutState === "owed").length,
                total: money(sumOf(confirmIds)),
              })} ${tp("treatments.offsetsNote")}`
            : ""
        }
        confirmLabel={tp("payouts.confirmAction")}
        onConfirm={() => confirmIds && approve(confirmIds)}
      />

      <ReasonDialog
        open={!!holdTarget}
        onOpenChange={(next) => !next && setHoldTarget(null)}
        title={tp("holds.dialogTitle")}
        description={
          holdTarget ? tp("holds.dialogBody", { patient: holdTarget.patientName, date: holdTarget.scheduledDate }) : undefined
        }
        label={tp("holds.reasonLabel")}
        placeholder={tp("holds.reasonPlaceholder")}
        confirmLabel={tp("holds.confirm")}
        isPending={isHolding}
        onConfirm={(reason) => holdTarget && hold({ id: holdTarget.id, reason })}
      />

      <ConfirmDialog
        open={!!releaseTarget}
        onOpenChange={(next) => !next && setReleaseTarget(null)}
        title={tp("holds.releaseTitle")}
        description={releaseTarget ? tp("holds.releaseBody", { date: releaseTarget.scheduledDate }) : ""}
        confirmLabel={tp("holds.release")}
        onConfirm={() => releaseTarget && release(releaseTarget)}
      />
    </div>
  );
}
