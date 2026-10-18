"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, Check, FileText, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { cn } from "@/lib/utils";
import {
  approveTreatmentType,
  fetchPractitionerTreatmentTypes,
  rejectTreatmentType,
  type AdminTreatmentTypeBlock,
} from "../actions";
import { ReasonDialog } from "../../payouts/payout-dialogs";

/**
 * Treatment-type review — therapist note #23. A therapist's offerings go live
 * one block at a time, and only once an admin approves them here: the type,
 * its specialties, the price, the session length, the certificate and the
 * client invoices behind the price. A session length other than 55 minutes is
 * flagged, because the Terms (§11.2) allow a shorter one only with Heali's
 * explicit approval — approving the block is that approval, so it is asked for
 * separately.
 */
export function TreatmentTypesReviewPanel({ practitionerId }: { practitionerId: string }) {
  const tp = useTranslations("adminPlus");
  const tc = useTranslations("common");
  const locale = useLocale();
  const numberLocale = locale === "he" ? "he-IL" : "en-GB";
  const queryClient = useQueryClient();
  const queryKey = ["admin-practitioner-treatment-types", practitionerId];
  const [durationConfirm, setDurationConfirm] = useState<AdminTreatmentTypeBlock | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminTreatmentTypeBlock | null>(null);

  const { data: blocks, isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => fetchPractitionerTreatmentTypes(practitionerId),
  });

  // The pending hub links to #treatment-types, but this panel renders only
  // after the page's own data arrives — too late for the browser's own jump.
  const hasBlocks = Boolean(blocks);
  useEffect(() => {
    if (hasBlocks && window.location.hash === "#treatment-types") {
      document.getElementById("treatment-types")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [hasBlocks]);

  const setStatus = async (blockId: string, status: AdminTreatmentTypeBlock["status"]) => {
    await queryClient.cancelQueries({ queryKey });
    const previous = queryClient.getQueryData<AdminTreatmentTypeBlock[]>(queryKey);
    queryClient.setQueryData<AdminTreatmentTypeBlock[]>(queryKey, (rows) =>
      rows?.map((b) => (b.id === blockId ? { ...b, status } : b))
    );
    return { previous };
  };
  const rollback = (ctx?: { previous?: AdminTreatmentTypeBlock[] }) => {
    if (ctx?.previous) queryClient.setQueryData(queryKey, ctx.previous);
  };
  /** Screens that show what the therapist offers, or what waits for review. */
  const touchOtherViews = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-practitioner", practitionerId] });
    queryClient.invalidateQueries({ queryKey: ["admin-pending"] });
  };

  const { mutate: approve, isPending: isApproving } = useMutation({
    mutationFn: (blockId: string) => approveTreatmentType(blockId),
    onMutate: async (blockId) => {
      setDurationConfirm(null);
      return setStatus(blockId, "approved");
    },
    onSuccess: (result, _id, ctx) => {
      if (!result.success) {
        rollback(ctx);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(tp("treatmentTypes.approvedToast"));
      // A custom type or specialty became a real taxonomy row — re-read the
      // names rather than guess them.
      queryClient.invalidateQueries({ queryKey });
      touchOtherViews();
    },
    onError: (_err, _id, ctx) => {
      rollback(ctx);
      toast.error(tc("error"));
    },
  });

  const { mutate: reject, isPending: isRejecting } = useMutation({
    mutationFn: (args: { blockId: string; reason: string }) => rejectTreatmentType(args.blockId, args.reason),
    onMutate: async (args) => {
      setRejectTarget(null);
      return setStatus(args.blockId, "rejected");
    },
    onSuccess: (result, _args, ctx) => {
      if (!result.success) {
        rollback(ctx);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(tp("treatmentTypes.rejectedToast"));
      touchOtherViews();
    },
    onError: (_err, _args, ctx) => {
      rollback(ctx);
      toast.error(tc("error"));
    },
  });

  const pendingCount = (blocks ?? []).filter((b) => b.status === "pending").length;

  return (
    <div id="treatment-types" className="scroll-mt-6 rounded-[12px] border border-border bg-white p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-medium text-black">{tp("treatmentTypes.title")}</h2>
          <p className="text-[13px] text-muted-foreground">{tp("treatmentTypes.hint")}</p>
        </div>
        {pendingCount > 0 && (
          <span className="rounded-full bg-[#FFF4D6] px-3 py-1 text-[13px] font-medium text-[#9A6700]">
            {tp("treatmentTypes.pendingCount", { count: pendingCount })}
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : isError || !blocks ? (
        <div className="flex flex-col items-center gap-2 py-6">
          <p className="text-[14px] text-muted-foreground">{tp("treatmentTypes.loadError")}</p>
          <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => void refetch()}>
            {tp("retry")}
          </Button>
        </div>
      ) : blocks.length === 0 ? (
        <p className="py-6 text-center text-[14px] text-muted-foreground">{tp("treatmentTypes.empty")}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {blocks.map((block) => (
            <div
              key={block.id}
              className={cn(
                "rounded-[10px] border p-4",
                block.status === "pending" ? "border-[#f2dda0] bg-[#fffbeb]" : "border-border-input bg-white"
              )}
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex flex-wrap items-center gap-2 text-[16px] font-semibold text-black">
                  {block.treatmentType}
                  {block.isCustomType && (
                    <span className="rounded-full bg-[#e9deff] px-2 py-0.5 text-[11px] font-medium text-[#5b21b6]">
                      {tp("treatmentTypes.newType")}
                    </span>
                  )}
                </h3>
                <StatusBadge status={block.status} />
              </div>

              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-[14px] sm:grid-cols-2">
                <div>
                  <dt className="text-[12px] text-muted-foreground">{tp("treatmentTypes.specialties")}</dt>
                  <dd className="text-black">
                    {[...block.specialties, ...block.customSpecialties].length > 0 ? (
                      <span className="flex flex-wrap gap-1">
                        {block.specialties.map((name, i) => (
                          <span key={`s${i}`} className="rounded-full bg-[#f4f7f7] px-2 py-0.5 text-[12px]">{name}</span>
                        ))}
                        {block.customSpecialties.map((name, i) => (
                          <span key={`c${i}`} className="rounded-full bg-[#e9deff] px-2 py-0.5 text-[12px] text-[#5b21b6]">
                            {tp("treatmentTypes.newSpecialty", { name })}
                          </span>
                        ))}
                      </span>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] text-muted-foreground">{tp("treatmentTypes.price")}</dt>
                  <dd className="tabular-nums text-black">
                    ₪{block.price.toLocaleString(numberLocale, { maximumFractionDigits: 2 })}
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] text-muted-foreground">{tp("treatmentTypes.duration")}</dt>
                  <dd
                    className={cn(
                      "inline-flex items-center gap-1 tabular-nums",
                      block.nonStandardDuration ? "rounded-[6px] bg-[#FFF4D6] px-2 py-0.5 font-medium text-[#9A6700]" : "text-black"
                    )}
                  >
                    {block.nonStandardDuration && <AlertTriangle className="size-3.5" />}
                    {tp("treatmentTypes.minutes", { minutes: block.durationMinutes })}
                  </dd>
                  {block.nonStandardDuration && (
                    <p className="mt-0.5 text-[12px] text-[#9A6700]">{tp("treatmentTypes.durationNote")}</p>
                  )}
                </div>
                <div>
                  <dt className="text-[12px] text-muted-foreground">{tp("treatmentTypes.certificate")}</dt>
                  <dd>
                    {block.certificateUrl ? (
                      <a
                        href={block.certificateUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary underline"
                      >
                        <FileText className="size-3.5" />
                        {tp("treatmentTypes.viewCertificate")}
                      </a>
                    ) : (
                      <span className="text-destructive">{tp("treatmentTypes.missing")}</span>
                    )}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-[12px] text-muted-foreground">
                    {tp("treatmentTypes.invoices", { count: block.invoiceUrls.length })}
                  </dt>
                  <dd className="flex flex-wrap gap-x-3 gap-y-1">
                    {block.invoiceUrls.length > 0 ? (
                      block.invoiceUrls.map((url, i) => (
                        <a key={`${i}-${url}`} href={`/api/client-document?path=${encodeURIComponent(url)}`} target="_blank" rel="noreferrer" className="text-primary underline">
                          {tp("treatmentTypes.invoiceN", { n: i + 1 })}
                        </a>
                      ))
                    ) : (
                      <span className="text-destructive">{tp("treatmentTypes.missing")}</span>
                    )}
                  </dd>
                </div>
              </dl>

              {block.status === "pending" && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={isApproving || isRejecting}
                    className="gap-2 bg-accent text-black"
                    onClick={() => (block.nonStandardDuration ? setDurationConfirm(block) : approve(block.id))}
                  >
                    <Check className="size-4" />
                    {tp("treatmentTypes.approve")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isApproving || isRejecting}
                    className="gap-2 border-destructive/40 text-destructive"
                    onClick={() => setRejectTarget(block)}
                  >
                    <X className="size-4" />
                    {tp("treatmentTypes.reject")}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!durationConfirm}
        onOpenChange={(next) => !next && setDurationConfirm(null)}
        title={tp("treatmentTypes.durationConfirmTitle")}
        description={
          durationConfirm
            ? tp("treatmentTypes.durationConfirmBody", {
                type: durationConfirm.treatmentType,
                minutes: durationConfirm.durationMinutes,
              })
            : ""
        }
        confirmLabel={tp("treatmentTypes.approve")}
        onConfirm={() => durationConfirm && approve(durationConfirm.id)}
      />

      <ReasonDialog
        open={!!rejectTarget}
        onOpenChange={(next) => !next && setRejectTarget(null)}
        title={tp("treatmentTypes.rejectTitle")}
        description={rejectTarget ? tp("treatmentTypes.rejectBody", { type: rejectTarget.treatmentType }) : undefined}
        label={tp("treatmentTypes.rejectReasonLabel")}
        confirmLabel={tp("treatmentTypes.reject")}
        destructive
        isPending={isRejecting}
        onConfirm={(reason) => rejectTarget && reject({ blockId: rejectTarget.id, reason })}
      />
    </div>
  );
}
