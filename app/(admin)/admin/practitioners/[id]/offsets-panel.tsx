"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { MinusCircle, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { offsetState, type PayoutOffset } from "@/lib/payouts/offsets";
import { addPayoutOffset, fetchPractitionerOffsets, releasePayoutOffset } from "../../payouts/actions";
import { OffsetDialog, ReasonDialog } from "../../payouts/payout-dialogs";

/**
 * Offsets — Therapist Agreement §7.5 — for one therapist: add one (amount and
 * reason; the therapist is told), withdraw one that hasn't been deducted yet,
 * and see the ones already deducted from a payment.
 */
export function PayoutOffsetsPanel({
  practitionerId,
  practitionerName,
}: {
  practitionerId: string;
  practitionerName: string;
}) {
  const tp = useTranslations("adminPlus");
  const tc = useTranslations("common");
  const locale = useLocale();
  const numberLocale = locale === "he" ? "he-IL" : "en-GB";
  const money = (n: number) => `₪${n.toLocaleString(numberLocale, { maximumFractionDigits: 2 })}`;
  const queryClient = useQueryClient();
  const queryKey = ["admin-practitioner-offsets", practitionerId];
  const [adding, setAdding] = useState(false);
  const [toRelease, setToRelease] = useState<PayoutOffset | null>(null);

  const { data: offsets, isLoading } = useQuery({
    queryKey,
    queryFn: () => fetchPractitionerOffsets(practitionerId),
  });

  const snapshot = async () => {
    await queryClient.cancelQueries({ queryKey });
    return { previous: queryClient.getQueryData<PayoutOffset[]>(queryKey) };
  };
  const rollback = (ctx?: { previous?: PayoutOffset[] }) => {
    if (ctx) queryClient.setQueryData(queryKey, ctx.previous);
  };

  const { mutate: add, isPending: isAdding } = useMutation({
    mutationFn: (args: { amount: number; reason: string }) =>
      addPayoutOffset(practitionerId, args.amount, args.reason),
    onMutate: async (args) => {
      const ctx = await snapshot();
      const tempId = `pending-${Date.now()}`;
      queryClient.setQueryData<PayoutOffset[]>(queryKey, (rows) => [
        {
          id: tempId,
          practitionerId,
          amount: args.amount,
          reason: args.reason,
          createdAt: new Date().toISOString(),
          appliedAt: null,
          releasedAt: null,
          releaseReason: null,
        },
        ...(rows ?? []),
      ]);
      setAdding(false);
      return { ...ctx, tempId };
    },
    onSuccess: (result, _args, ctx) => {
      if (!result.success || !result.offset) {
        rollback(ctx);
        toast.error(result.error ?? tc("error"));
        return;
      }
      const saved = result.offset;
      queryClient.setQueryData<PayoutOffset[]>(queryKey, (rows) =>
        rows?.map((o) => (o.id === ctx?.tempId ? saved : o))
      );
      toast.success(tp("offsets.addedToast"));
      queryClient.invalidateQueries({ queryKey: ["admin-payouts"] });
    },
    onError: (_err, _args, ctx) => {
      rollback(ctx);
      toast.error(tc("error"));
    },
  });

  const { mutate: release, isPending: isReleasing } = useMutation({
    mutationFn: (args: { id: string; reason: string }) => releasePayoutOffset(args.id, args.reason),
    onMutate: async (args) => {
      const ctx = await snapshot();
      const at = new Date().toISOString();
      queryClient.setQueryData<PayoutOffset[]>(queryKey, (rows) =>
        rows?.map((o) => (o.id === args.id ? { ...o, releasedAt: at, releaseReason: args.reason || null } : o))
      );
      setToRelease(null);
      return ctx;
    },
    onSuccess: (result, _args, ctx) => {
      if (!result.success) {
        rollback(ctx);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(tp("offsets.releasedToast"));
      queryClient.invalidateQueries({ queryKey: ["admin-payouts"] });
    },
    onError: (_err, _args, ctx) => {
      rollback(ctx);
      toast.error(tc("error"));
    },
  });

  const openTotal = (offsets ?? [])
    .filter((o) => offsetState(o) === "open")
    .reduce((s, o) => s + o.amount, 0);

  return (
    <div className="rounded-[12px] border border-border bg-white p-6">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="text-[18px] font-semibold text-black">{tp("offsets.title")}</h2>
        <Button type="button" variant="secondary" className="h-9 gap-1.5 bg-[#f4f7f7] px-3 text-[13px]" onClick={() => setAdding(true)}>
          <MinusCircle className="size-4" />
          {tp("offsets.add")}
        </Button>
      </div>
      <p className="mb-4 text-[13px] text-muted-foreground">
        {openTotal > 0 ? tp("payouts.therapistOffsets", { amount: money(openTotal) }) : tp("offsets.hint")}
      </p>

      {isLoading ? (
        <div className="flex justify-center py-4"><Spinner /></div>
      ) : !offsets || offsets.length === 0 ? (
        <p className="text-[14px] text-muted-foreground">{tp("offsets.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {offsets.map((o) => {
            const state = offsetState(o);
            return (
              <li key={o.id} className="rounded-[10px] border border-border-input px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="tabular-nums font-medium text-destructive">−{money(o.amount)}</span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[12px]",
                      state === "open" ? "bg-[#FFF4D6] text-[#9A6700]" : "bg-[#f4f7f7] text-foreground"
                    )}
                  >
                    {state === "open"
                      ? tp("offsetState.open")
                      : state === "applied"
                        ? tp("offsets.appliedOn", { date: (o.appliedAt ?? "").slice(0, 10) })
                        : tp("offsets.releasedOn", { date: (o.releasedAt ?? "").slice(0, 10) })}
                  </span>
                </div>
                <p className="mt-1 text-[13px] text-muted-foreground">{o.reason}</p>
                <div className="mt-1 flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
                  <span className="tabular-nums">{o.createdAt.slice(0, 10)}</span>
                  {state === "open" && !o.id.startsWith("pending-") && (
                    <button
                      type="button"
                      disabled={isReleasing}
                      onClick={() => setToRelease(o)}
                      className="inline-flex items-center gap-1 hover:text-foreground"
                    >
                      <Undo2 className="size-3" />
                      {tp("offsets.release")}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <OffsetDialog
        open={adding}
        onOpenChange={setAdding}
        therapistName={practitionerName}
        isPending={isAdding}
        onConfirm={(amount, reason) => add({ amount, reason })}
      />
      <ReasonDialog
        open={!!toRelease}
        onOpenChange={(next) => !next && setToRelease(null)}
        title={tp("offsets.releaseTitle")}
        description={
          toRelease ? tp("offsets.releaseBody", { name: practitionerName, amount: money(toRelease.amount) }) : undefined
        }
        label={tp("offsets.releaseReasonLabel")}
        confirmLabel={tp("offsets.release")}
        isPending={isReleasing}
        minLength={0}
        onConfirm={(reason) => toRelease && release({ id: toRelease.id, reason })}
      />
    </div>
  );
}
