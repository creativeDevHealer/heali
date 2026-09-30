"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  approvePackageCancellation,
  fetchPackageCancellationRequests,
  markPackageRefundDone,
  rejectPackageCancellation,
  type PackageCancellationRequest,
} from "./actions";

type Status = PackageCancellationRequest["status"];
const STATUSES: Status[] = ["pending", "approved", "rejected"];

/**
 * Package cancellations — Terms of Use §8.6, §9.
 *
 * Its own queue beside the wallet-credit refunds above: each request shows what
 * was paid, the sessions used (at max(₪350, their regular price)), the fee and
 * the refund, and who the money goes back to. Approving recomputes the figures,
 * closes the package and refunds the original payer — automatically through
 * CardCom when the purchase has a card transaction, otherwise the request stays
 * flagged here until the team marks the manual refund done.
 */
export function PackageCancellations() {
  const t = useTranslations("packagesPlus");
  const tRefunds = useTranslations("admin.refunds");
  const tc = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const numberLocale = locale === "he" ? "he-IL" : "en-GB";
  const money = (n: number) => `₪${n.toLocaleString(numberLocale, { maximumFractionDigits: 2 })}`;
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(numberLocale, { day: "2-digit", month: "2-digit", year: "numeric" });

  const [status, setStatus] = useState<Status>("pending");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const key = ["admin-package-cancellations", status] as const;

  const { data: requests = [], isLoading, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: () => fetchPackageCancellationRequests(status),
  });

  // A decided request leaves the pending list at once; a refusal puts it back.
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      approve ? approvePackageCancellation(id, notes[id]) : rejectPackageCancellation(id, notes[id]),
    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<PackageCancellationRequest[]>(key);
      queryClient.setQueryData<PackageCancellationRequest[]>(key, (rows) => rows?.filter((r) => r.id !== id));
      return { previous };
    },
    onSuccess: (result, { approve }, context) => {
      if (!result.success) {
        queryClient.setQueryData(key, context?.previous);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(approve ? t("adminApproved") : t("adminRejected"));
      // The request now belongs in the approved / rejected list.
      void queryClient.invalidateQueries({
        queryKey: ["admin-package-cancellations", approve ? "approved" : "rejected"],
      });
    },
    onError: (_error, _vars, context) => {
      queryClient.setQueryData(key, context?.previous);
      toast.error(tc("error"));
    },
  });

  const markDone = useMutation({
    mutationFn: (id: string) => markPackageRefundDone(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<PackageCancellationRequest[]>(key);
      queryClient.setQueryData<PackageCancellationRequest[]>(key, (rows) =>
        rows?.map((r) => (r.id === id ? { ...r, refundedAt: new Date().toISOString() } : r))
      );
      return { previous };
    },
    onSuccess: (result, _id, context) => {
      if (!result.success) {
        queryClient.setQueryData(key, context?.previous);
        toast.error(result.error ?? tc("error"));
      } else toast.success(t("adminRefundMarked"));
    },
    onError: (_error, _id, context) => {
      queryClient.setQueryData(key, context?.previous);
      toast.error(tc("error"));
    },
  });

  const statusLabel: Record<Status, string> = {
    pending: tRefunds("tabPending"),
    approved: tRefunds("tabApproved"),
    rejected: tRefunds("tabRejected"),
  };

  return (
    <section className="mt-12">
      <h2 className="mb-1 text-[22px] font-bold text-black md:text-[26px]">{t("adminTitle")}</h2>
      <p className="mb-5 text-[15px] text-muted-foreground">{t("adminSubtitle")}</p>

      <div className="mb-6 flex w-full max-w-[500px] rounded-[10px] bg-white p-[6px]">
        {STATUSES.map((s) => (
          <button
            key={s}
            onClick={() => setStatus(s)}
            className={cn(
              "flex-1 rounded-[8px] py-2.5 text-[15px] transition-colors",
              status === s ? "bg-accent font-normal text-black" : "font-light text-black"
            )}
          >
            {statusLabel[s]}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : isError ? (
        <div className="flex flex-col items-center gap-3 py-12">
          <p className="text-[15px] text-muted-foreground">{tRefunds("loadError")}</p>
          <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">
            {tRefunds("retry")}
          </Button>
        </div>
      ) : requests.length === 0 ? (
        <div className="rounded-[16px] border border-border bg-white py-12 text-center text-[15px] text-muted-foreground">
          {t("adminEmpty")}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {requests.map((r) => {
            const busy = (decide.isPending && decide.variables?.id === r.id) || (markDone.isPending && markDone.variables === r.id);
            return (
              <div key={r.id} className="rounded-[12px] border border-border bg-white p-5">
                <div className="mb-3 flex items-start justify-between gap-4">
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="truncate text-[16px] font-medium text-black">
                      {r.packageName}
                      {r.isGift ? ` · ${t("adminGiftBadge")}` : ""}
                    </p>
                    <p className="text-[13px] text-[#9F9F9F]">
                      {t("adminRequestedBy", { name: r.requesterName })}
                      {r.requesterEmail ? ` · ${r.requesterEmail}` : ""} · {date(r.createdAt)}
                    </p>
                    <p className="text-[13px] text-[#9F9F9F]">
                      {t("adminPurchasedOn", { date: date(r.purchasedAt) })}
                    </p>
                  </div>
                  <div className="shrink-0 text-end">
                    <span className="text-[22px] font-bold text-black">{money(r.refundAmount)}</span>
                    <p className="text-[12px] text-muted-foreground">{t("cancelRefund")}</p>
                  </div>
                </div>

                <dl className="mb-3 grid gap-x-6 gap-y-1 rounded-[8px] bg-[#f4f7f7] p-3 text-[14px] sm:grid-cols-2">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{t("cancelPaid")}</dt>
                    <dd className="tabular-nums">{money(r.amountPaid)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{t("cancelUsed", { count: r.usedSessions })}</dt>
                    <dd className="tabular-nums">−{money(r.usedValue)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{t("cancelFee")}</dt>
                    <dd className="tabular-nums">−{money(r.fee)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{t("adminPayer")}</dt>
                    <dd className="truncate">
                      {r.payerIsSomeoneElse
                        ? [r.payerName, r.payerEmail].filter(Boolean).join(" · ") || "—"
                        : t("adminPayerIsRequester")}
                    </dd>
                  </div>
                </dl>

                {r.reason ? (
                  <div className="mb-3 rounded-[8px] bg-[#f4f7f7] p-3">
                    <p className="mb-1 text-[12px] text-[#666]">{tRefunds("reasonLabel")}</p>
                    <p className="whitespace-pre-wrap text-[15px] text-foreground">{r.reason}</p>
                  </div>
                ) : null}

                {status === "pending" ? (
                  <>
                    <p className="mb-2 text-[13px] text-muted-foreground">
                      {r.hasCardTransaction ? t("adminWillRefundCard") : t("adminWillRefundManual")}
                    </p>
                    <textarea
                      value={notes[r.id] ?? ""}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                      placeholder={tRefunds("notesPlaceholder")}
                      rows={2}
                      className="mb-3 w-full resize-none rounded-[8px] border border-border-input bg-white p-2.5 text-[14px] text-foreground placeholder:text-muted-foreground"
                    />
                    <div className="flex gap-2">
                      <Button
                        onClick={() => decide.mutate({ id: r.id, approve: true })}
                        disabled={busy}
                        className="bg-accent text-black hover:bg-accent/90"
                      >
                        <Check className="me-1 size-4" /> {t("adminApprove")}
                      </Button>
                      <Button
                        onClick={() => decide.mutate({ id: r.id, approve: false })}
                        disabled={busy}
                        variant="secondary"
                        className="bg-[#ffe0e2] text-destructive hover:bg-[#ffd0d3]"
                      >
                        <X className="me-1 size-4" /> {tRefunds("rejectAction")}
                      </Button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col gap-2">
                    {status === "approved" && (
                      <div className="flex flex-wrap items-center gap-3 text-[14px]">
                        {r.refundAmount <= 0 ? (
                          <span className="text-muted-foreground">{t("adminNoRefundDue")}</span>
                        ) : r.refundMethod === "cardcom" ? (
                          <span className="rounded-full bg-accent/20 px-3 py-1 text-[13px] text-green-800">
                            {t("adminRefundedCard")}
                          </span>
                        ) : r.refundedAt ? (
                          <span className="rounded-full bg-accent/20 px-3 py-1 text-[13px] text-green-800">
                            {t("adminRefundedManual", { date: date(r.refundedAt) })}
                          </span>
                        ) : (
                          <>
                            <span className="rounded-full bg-[#FFF4D6] px-3 py-1 text-[13px] font-medium text-[#9A6700]">
                              {t("adminManualRefundNeeded")}
                            </span>
                            <Button
                              variant="secondary"
                              className="bg-[#f4f7f7]"
                              disabled={busy}
                              onClick={() => markDone.mutate(r.id)}
                            >
                              {t("adminMarkRefunded")}
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                    {r.adminNotes && (
                      <div className="rounded-[8px] bg-[#f4f7f7] p-3">
                        <p className="mb-1 text-[12px] text-[#666]">{tRefunds("adminNotesLabel")}</p>
                        <p className="whitespace-pre-wrap text-[14px] text-foreground">{r.adminNotes}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
