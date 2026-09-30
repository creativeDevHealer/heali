"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Check, Download, Lock, MinusCircle, Undo2, Unlock, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { downloadBase64, XLSX_MIME } from "@/lib/download";
import { offsetState, offsetsCoveredBy } from "@/lib/payouts/offsets";
import {
  addPayoutOffset,
  exportPayoutsXlsx,
  fetchPayouts,
  releasePayoutHold,
  releasePayoutOffset,
  setPayoutHold,
  setSessionsPaid,
  type PayoutSession,
  type PayoutTherapistGroup,
  type PayoutsView,
} from "./actions";
import { OffsetDialog, ReasonDialog } from "./payout-dialogs";

const VAT_LABEL_KEYS: Record<PayoutTherapistGroup["vatStatus"], string> = {
  exempt: "vatExempt",
  registered: "vatRegistered",
  unknown: "vatUnknown",
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A session an admin may pay now: not paid, not held. */
const isOpen = (s: PayoutSession) => !s.paidOutAt && !s.heldAt;

/**
 * Totals are always re-derived from the sessions, so an optimistic edit to one
 * session can never leave a month or therapist total disagreeing with its rows.
 */
function withTotals(view: PayoutsView): PayoutsView {
  return {
    ...view,
    months: view.months.map((month) => {
      const therapists = month.therapists.map((therapist) => {
        let owed = 0;
        let paid = 0;
        let held = 0;
        for (const s of therapist.sessions) {
          if (s.paidOutAt) paid += s.payout;
          else if (s.heldAt) held += s.payout;
          else owed += s.payout;
        }
        return { ...therapist, owed: round2(owed), paid: round2(paid), held: round2(held) };
      });
      return {
        ...month,
        therapists,
        owed: round2(therapists.reduce((s, t) => s + t.owed, 0)),
        paid: round2(therapists.reduce((s, t) => s + t.paid, 0)),
        held: round2(therapists.reduce((s, t) => s + t.held, 0)),
      };
    }),
  };
}

function patchSessions(view: PayoutsView, ids: Set<string>, patch: (s: PayoutSession) => PayoutSession): PayoutsView {
  return withTotals({
    ...view,
    months: view.months.map((m) => ({
      ...m,
      therapists: m.therapists.map((t) => ({
        ...t,
        sessions: t.sessions.map((s) => (ids.has(s.bookingId) ? patch(s) : s)),
      })),
    })),
  });
}

type PaidConfirm = { ids: string[]; paid: boolean; label: string };

/**
 * Payouts — admin requirements, 2026-09 (section 4). Everyone to pay, by the
 * month the treatments were performed; paid session by session, by therapist
 * or by the whole month in one click (client notes 2026-09-28 §1); holds and
 * offsets (Agreement §7.4–7.5); Excel export.
 */
export default function AdminPayoutsPage() {
  const t = useTranslations("adminPanel.payouts");
  const tp = useTranslations("adminPlus");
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
  const [confirm, setConfirm] = useState<PaidConfirm | null>(null);
  const [holdTarget, setHoldTarget] = useState<PayoutSession | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<PayoutSession | null>(null);
  const [offsetTarget, setOffsetTarget] = useState<{ id: string; name: string } | null>(null);
  const [offsetToRelease, setOffsetToRelease] = useState<{ id: string; name: string; amount: number } | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const queryKey = ["admin-payouts", month, includePaid];
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => fetchPayouts({ month, includePaid }),
  });

  /**
   * Every cached payouts view (each month filter is its own entry) gets the
   * same optimistic edit; the snapshot is what a failure rolls back to.
   */
  const optimistic = async (edit: (view: PayoutsView) => PayoutsView) => {
    await queryClient.cancelQueries({ queryKey: ["admin-payouts"] });
    const previous = queryClient.getQueriesData<PayoutsView>({ queryKey: ["admin-payouts"] });
    queryClient.setQueriesData<PayoutsView>({ queryKey: ["admin-payouts"] }, (view) => (view ? edit(view) : view));
    return { previous };
  };
  const rollback = (ctx?: { previous: [readonly unknown[], PayoutsView | undefined][] }) =>
    ctx?.previous.forEach(([key, value]) => queryClient.setQueryData(key, value));
  /** Other screens that show payout state; this one is already up to date. */
  const touchOtherViews = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-finance"] });
    queryClient.invalidateQueries({ queryKey: ["admin-treatments"] });
  };

  const { mutate: markPaid, isPending } = useMutation({
    mutationFn: (args: { ids: string[]; paid: boolean }) => setSessionsPaid(args.ids, args.paid),
    onMutate: async (args) => {
      const at = new Date().toISOString();
      const ids = new Set(args.ids);
      setSelected([]);
      setConfirm(null);
      return optimistic((view) =>
        patchSessions(view, ids, (s) =>
          args.paid ? (isOpen(s) ? { ...s, paidOutAt: at } : s) : { ...s, paidOutAt: null }
        )
      );
    },
    onSuccess: (result, args, ctx) => {
      if (!result.success) {
        rollback(ctx);
        toast.error(result.error ?? tc("error"));
        return;
      }
      const count = result.updated ?? args.ids.length;
      if (!args.paid) toast.success(t("markedUnpaid", { count }));
      else if (result.deducted) {
        toast.success(tp("payouts.markedPaidWithOffsets", { count, amount: money(result.deducted) }));
      } else toast.success(t("markedPaid", { count }));
      if (result.skipped) toast.message(tp("payouts.skipped", { count: result.skipped }));
      // Offsets deducted (or put back) on the server — pull the lists again.
      queryClient.invalidateQueries({ queryKey: ["admin-payouts"] });
      touchOtherViews();
    },
    onError: (_err, _args, ctx) => {
      rollback(ctx);
      toast.error(tc("error"));
    },
  });

  const { mutate: hold, isPending: isHolding } = useMutation({
    mutationFn: (args: { bookingId: string; reason: string }) => setPayoutHold(args.bookingId, args.reason),
    onMutate: async (args) => {
      const at = new Date().toISOString();
      setHoldTarget(null);
      setSelected((prev) => prev.filter((id) => id !== args.bookingId));
      return optimistic((view) =>
        patchSessions(view, new Set([args.bookingId]), (s) => ({ ...s, heldAt: at, holdReason: args.reason }))
      );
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
    mutationFn: (bookingId: string) => releasePayoutHold(bookingId),
    onMutate: async (bookingId) => {
      setReleaseTarget(null);
      return optimistic((view) =>
        patchSessions(view, new Set([bookingId]), (s) => ({ ...s, heldAt: null, holdReason: null }))
      );
    },
    onSuccess: (result, _id, ctx) => {
      if (!result.success) {
        rollback(ctx);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(tp("holds.releasedToast"));
      touchOtherViews();
    },
    onError: (_err, _id, ctx) => {
      rollback(ctx);
      toast.error(tc("error"));
    },
  });

  const { mutate: addOffset, isPending: isAddingOffset } = useMutation({
    mutationFn: (args: { practitionerId: string; name: string; amount: number; reason: string }) =>
      addPayoutOffset(args.practitionerId, args.amount, args.reason),
    onMutate: async (args) => {
      setOffsetTarget(null);
      const temp = {
        id: `pending-${Date.now()}`,
        practitionerId: args.practitionerId,
        practitionerName: args.name,
        amount: args.amount,
        reason: args.reason,
        createdAt: new Date().toISOString(),
        appliedAt: null,
        releasedAt: null,
        releaseReason: null,
      };
      return { ...(await optimistic((view) => ({ ...view, offsets: [...view.offsets, temp] }))), tempId: temp.id };
    },
    onSuccess: (result, _args, ctx) => {
      if (!result.success || !result.offset) {
        rollback(ctx);
        toast.error(result.error ?? tc("error"));
        return;
      }
      // Swap the placeholder for the saved row, keeping its display name.
      const saved = result.offset;
      queryClient.setQueriesData<PayoutsView>({ queryKey: ["admin-payouts"] }, (view) =>
        view
          ? { ...view, offsets: view.offsets.map((o) => (o.id === ctx?.tempId ? { ...o, ...saved } : o)) }
          : view
      );
      toast.success(tp("offsets.addedToast"));
      queryClient.invalidateQueries({ queryKey: ["admin-practitioner-offsets", saved.practitionerId] });
    },
    onError: (_err, _args, ctx) => {
      rollback(ctx);
      toast.error(tc("error"));
    },
  });

  const { mutate: withdrawOffset, isPending: isWithdrawing } = useMutation({
    mutationFn: (args: { id: string; reason: string }) => releasePayoutOffset(args.id, args.reason),
    onMutate: async (args) => {
      setOffsetToRelease(null);
      const at = new Date().toISOString();
      return optimistic((view) => ({
        ...view,
        offsets: view.offsets.map((o) =>
          o.id === args.id ? { ...o, releasedAt: at, releaseReason: args.reason || null } : o
        ),
      }));
    },
    onSuccess: (result, _args, ctx) => {
      if (!result.success) {
        rollback(ctx);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(tp("offsets.releasedToast"));
    },
    onError: (_err, _args, ctx) => {
      rollback(ctx);
      toast.error(tc("error"));
    },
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
  /** Select (or clear) a whole set at once — a therapist, or a month. */
  const toggleAll = (ids: string[]) =>
    setSelected((prev) => {
      const all = ids.length > 0 && ids.every((id) => prev.includes(id));
      return all ? prev.filter((id) => !ids.includes(id)) : [...new Set([...prev, ...ids])];
    });
  const openIds = (therapist: PayoutTherapistGroup) =>
    therapist.sessions.filter(isOpen).map((s) => s.bookingId);

  const months = data?.months ?? [];
  const allSessions = months.flatMap((m) => m.therapists.flatMap((th) => th.sessions.map((s) => ({ s, th }))));
  const totalOwed = months.reduce((s, m) => s + m.owed, 0);
  const totalHeld = months.reduce((s, m) => s + m.held, 0);
  const openOffsets = (data?.offsets ?? []).filter((o) => offsetState(o) === "open");
  const openOffsetTotal = openOffsets.reduce((s, o) => s + o.amount, 0);

  /**
   * What the confirm dialog says: how many sessions, their total, and — when
   * the therapists involved owe offsets — what will be deducted and the net
   * transfer. The server applies the same rule (lib/payouts/offsets.ts).
   */
  const describePayment = (ids: string[]) => {
    const chosen = allSessions.filter(({ s }) => ids.includes(s.bookingId) && isOpen(s));
    const total = round2(chosen.reduce((sum, { s }) => sum + s.payout, 0));
    const gross = new Map<string, number>();
    for (const { s, th } of chosen) gross.set(th.practitionerId, (gross.get(th.practitionerId) ?? 0) + s.payout);
    let deducted = 0;
    for (const [practitionerId, amount] of gross) {
      const theirs = openOffsets.filter((o) => o.practitionerId === practitionerId);
      deducted += offsetsCoveredBy(theirs, amount).reduce((sum, o) => sum + o.amount, 0);
    }
    deducted = round2(deducted);
    const body = tp("payouts.confirmBody", { count: chosen.length, total: money(total) });
    return deducted > 0
      ? `${body} ${tp("payouts.confirmOffsets", { amount: money(deducted), net: money(round2(total - deducted)) })}`
      : body;
  };

  const selectedTotal = round2(
    allSessions.filter(({ s }) => selected.includes(s.bookingId)).reduce((sum, { s }) => sum + s.payout, 0)
  );

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-1">{tLegacy("title")}</h1>
          <p className="text-muted-foreground text-[14px]">
            {t("subtitle", { days: data?.termsDays ?? 40 })}
          </p>
          <p className="text-muted-foreground text-[13px]">{tp("payouts.eligibilityNote")}</p>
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
            disabled={isPending}
            onClick={() => setConfirm({ ids: selected, paid: true, label: t("selectedSessions", { count: selected.length }) })}
            className="gap-2"
          >
            <Check className="size-4" />
            {tp("payouts.approveSelected", { count: selected.length, total: money(selectedTotal) })}
          </Button>
        )}
        <span className="ms-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] text-muted-foreground">
          <span>
            {t("totalOwed")}: <strong className="text-primary">{money(totalOwed)}</strong>
          </span>
          {totalHeld > 0 && (
            <span>
              {tp("payouts.totalHeld")}: <strong className="text-[#9A6700]">{money(totalHeld)}</strong>
            </span>
          )}
          {openOffsetTotal > 0 && (
            <span>
              {tp("payouts.totalOffsets")}: <strong className="text-destructive">−{money(openOffsetTotal)}</strong>
            </span>
          )}
        </span>
      </div>

      {/* Agreement §7.5 — offsets are the therapist's, not a month's, so they
          are listed once for the whole screen. */}
      {data && data.offsets.length > 0 && (
        <section className="mb-8 rounded-[12px] border border-border bg-white p-5">
          <h2 className="text-[18px] font-semibold text-black">{tp("offsets.title")}</h2>
          <p className="mb-3 text-[13px] text-muted-foreground">{tp("offsets.hint")}</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-[14px]">
              <thead>
                <tr className="border-b border-border text-[13px] text-muted-foreground">
                  <th className="py-2 text-start font-medium">{tp("offsets.colTherapist")}</th>
                  <th className="py-2 text-start font-medium">{tp("offsets.colAmount")}</th>
                  <th className="py-2 text-start font-medium">{tp("offsets.colReason")}</th>
                  <th className="py-2 text-start font-medium">{tp("offsets.colAdded")}</th>
                  <th className="py-2 text-start font-medium">{tp("offsets.colStatus")}</th>
                </tr>
              </thead>
              <tbody>
                {data.offsets.map((o) => {
                  const state = offsetState(o);
                  return (
                    <tr key={o.id} className="border-b border-border/50 last:border-0">
                      <td className="py-2 text-black">{o.practitionerName}</td>
                      <td className="py-2 tabular-nums text-destructive">−{money(o.amount)}</td>
                      <td className="py-2 text-muted-foreground">{o.reason}</td>
                      <td className="py-2 tabular-nums text-muted-foreground">{o.createdAt.slice(0, 10)}</td>
                      <td className="py-2">
                        {state === "open" ? (
                          <span className="inline-flex items-center gap-2">
                            <span className="rounded-full bg-[#FFF4D6] px-2.5 py-0.5 text-[12px] text-[#9A6700]">
                              {tp("offsetState.open")}
                            </span>
                            {!o.id.startsWith("pending-") && (
                              <button
                                type="button"
                                onClick={() => setOffsetToRelease({ id: o.id, name: o.practitionerName, amount: o.amount })}
                                className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground"
                              >
                                <Undo2 className="size-3" />
                                {tp("offsets.release")}
                              </button>
                            )}
                          </span>
                        ) : (
                          <span className="rounded-full bg-[#f4f7f7] px-2.5 py-0.5 text-[12px] text-foreground">
                            {state === "applied"
                              ? tp("offsets.appliedOn", { date: (o.appliedAt ?? "").slice(0, 10) })
                              : tp("offsets.releasedOn", { date: (o.releasedAt ?? "").slice(0, 10) })}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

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
          {data.months.map((group) => {
            const monthIds = group.therapists.flatMap(openIds);
            const monthAllSelected = monthIds.length > 0 && monthIds.every((id) => selected.includes(id));
            return (
              <section key={group.month}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <h2 className="text-[20px] font-semibold text-black">
                      {t("monthHeading", { month: monthLabel(group.month) })}
                    </h2>
                    {/* Client notes 2026-09-28 §1 — the whole month in one go. */}
                    {monthIds.length > 0 && (
                      <label className="flex items-center gap-2 text-[14px] text-foreground">
                        <input
                          type="checkbox"
                          className="size-4 accent-primary"
                          checked={monthAllSelected}
                          onChange={() => toggleAll(monthIds)}
                        />
                        {tp("payouts.selectMonth", { month: monthLabel(group.month), count: monthIds.length })}
                      </label>
                    )}
                  </div>
                  <span className="text-[14px] text-muted-foreground">
                    {t("owed")}: <strong className="text-black">{money(group.owed)}</strong>
                    {group.paid > 0 && <> · {t("paid")}: {money(group.paid)}</>}
                    {group.held > 0 && <> · {tp("payouts.totalHeld")}: {money(group.held)}</>}
                  </span>
                </div>

                <div className="flex flex-col gap-4">
                  {group.therapists.map((therapist) => {
                    const hasBank = Boolean(therapist.bankAccountNumber && therapist.bankBranchNumber && (therapist.bankNumber || therapist.bankName));
                    const open = openIds(therapist);
                    const theirOffsets = openOffsets.filter((o) => o.practitionerId === therapist.practitionerId);
                    const theirOffsetTotal = theirOffsets.reduce((s, o) => s + o.amount, 0);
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
                            {theirOffsetTotal > 0 && (
                              <p className="text-[13px] text-destructive">
                                {tp("payouts.therapistOffsets", { amount: money(theirOffsetTotal) })}
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="text-[20px] font-bold text-primary">{money(therapist.owed)}</span>
                            <Button
                              type="button"
                              variant="secondary"
                              className="gap-2 bg-[#f4f7f7]"
                              onClick={() => setOffsetTarget({ id: therapist.practitionerId, name: therapist.practitionerName })}
                            >
                              <MinusCircle className="size-4" />
                              {tp("offsets.add")}
                            </Button>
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
                          <table className="w-full min-w-[820px] text-[14px]">
                            <thead>
                              <tr className="border-b border-border text-[13px] text-muted-foreground">
                                <th className="w-8 py-2">
                                  {open.length > 0 && (
                                    <input
                                      type="checkbox"
                                      aria-label={therapist.practitionerName}
                                      className="size-4 accent-primary"
                                      checked={open.every((id) => selected.includes(id))}
                                      onChange={() => toggleAll(open)}
                                    />
                                  )}
                                </th>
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
                                    {isOpen(s) && (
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
                                    {s.basis !== "qr" && (
                                      <span className="block text-[12px]">{tp(`basis.${s.basis}`)}</span>
                                    )}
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
                                    ) : s.heldAt ? (
                                      <span className="flex flex-col items-start gap-1">
                                        <span className="inline-flex items-center gap-2">
                                          <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF4D6] px-2.5 py-0.5 text-[12px] text-[#9A6700]">
                                            <Lock className="size-3" />
                                            {tp("payoutState.held")}
                                          </span>
                                          <button
                                            type="button"
                                            disabled={isReleasing}
                                            onClick={() => setReleaseTarget(s)}
                                            className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground"
                                          >
                                            <Unlock className="size-3" />
                                            {tp("holds.release")}
                                          </button>
                                        </span>
                                        {s.holdReason && (
                                          <span className="max-w-[220px] text-[12px] text-muted-foreground">{s.holdReason}</span>
                                        )}
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-2">
                                        <span className={cn("rounded-full px-2.5 py-0.5 text-[12px]", s.dueDate < new Date().toISOString().slice(0, 10) ? "bg-[#FFF4D6] text-[#9A6700]" : "bg-[#f4f7f7] text-foreground")}>
                                          {t("unpaid")}
                                        </span>
                                        <button
                                          type="button"
                                          disabled={isHolding}
                                          onClick={() => setHoldTarget(s)}
                                          className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground"
                                        >
                                          <Lock className="size-3" />
                                          {tp("holds.hold")}
                                        </button>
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
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(next) => !next && setConfirm(null)}
        title={confirm?.paid ? tp("payouts.confirmTitle") : t("confirmUnpaidTitle")}
        description={
          confirm
            ? confirm.paid
              ? describePayment(confirm.ids)
              : t("confirmUnpaidBody", { count: confirm.ids.length, label: confirm.label })
            : ""
        }
        confirmLabel={confirm?.paid ? tp("payouts.confirmAction") : t("undo")}
        onConfirm={() => confirm && markPaid({ ids: confirm.ids, paid: confirm.paid })}
        destructive={confirm ? !confirm.paid : false}
      />

      <ReasonDialog
        open={!!holdTarget}
        onOpenChange={(next) => !next && setHoldTarget(null)}
        title={tp("holds.dialogTitle")}
        description={
          holdTarget
            ? tp("holds.dialogBody", { patient: holdTarget.patientName, date: holdTarget.scheduledDate })
            : undefined
        }
        label={tp("holds.reasonLabel")}
        placeholder={tp("holds.reasonPlaceholder")}
        confirmLabel={tp("holds.confirm")}
        isPending={isHolding}
        onConfirm={(reason) => holdTarget && hold({ bookingId: holdTarget.bookingId, reason })}
      />

      <ConfirmDialog
        open={!!releaseTarget}
        onOpenChange={(next) => !next && setReleaseTarget(null)}
        title={tp("holds.releaseTitle")}
        description={releaseTarget ? tp("holds.releaseBody", { date: releaseTarget.scheduledDate }) : ""}
        confirmLabel={tp("holds.release")}
        onConfirm={() => releaseTarget && release(releaseTarget.bookingId)}
      />

      <OffsetDialog
        open={!!offsetTarget}
        onOpenChange={(next) => !next && setOffsetTarget(null)}
        therapistName={offsetTarget?.name ?? ""}
        isPending={isAddingOffset}
        onConfirm={(amount, reason) =>
          offsetTarget && addOffset({ practitionerId: offsetTarget.id, name: offsetTarget.name, amount, reason })
        }
      />

      <ReasonDialog
        open={!!offsetToRelease}
        onOpenChange={(next) => !next && setOffsetToRelease(null)}
        title={tp("offsets.releaseTitle")}
        description={
          offsetToRelease
            ? tp("offsets.releaseBody", { name: offsetToRelease.name, amount: money(offsetToRelease.amount) })
            : undefined
        }
        label={tp("offsets.releaseReasonLabel")}
        confirmLabel={tp("offsets.release")}
        isPending={isWithdrawing}
        minLength={0}
        onConfirm={(reason) => offsetToRelease && withdrawOffset({ id: offsetToRelease.id, reason })}
      />
    </div>
  );
}
