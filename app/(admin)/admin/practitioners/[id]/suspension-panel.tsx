"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { setPractitionerSuspended } from "../actions";
import { fetchPractitionerSuspension, type PractitionerSuspension } from "./suspension-actions";

/**
 * Suspension — Therapist Agreement §18.2. The same action the therapists
 * list's menu uses: the profile is hidden and takes no new bookings, the
 * therapist can still log in, and sessions already booked stand. A reason is
 * required to suspend; the therapist is told in the app and by email.
 */
export function SuspensionPanel({
  practitionerId,
  practitionerName,
}: {
  practitionerId: string;
  practitionerName: string;
}) {
  const t = useTranslations("contentPlus.practitioners");
  const tc = useTranslations("common");
  const queryClient = useQueryClient();
  const queryKey = ["admin-practitioner-suspension", practitionerId];
  const [dialogOpen, setDialogOpen] = useState(false);
  const [reason, setReason] = useState("");

  const { data: state, isLoading } = useQuery({
    queryKey,
    queryFn: () => fetchPractitionerSuspension(practitionerId),
  });
  const suspended = Boolean(state?.suspendedAt);

  const { mutate: toggle, isPending } = useMutation({
    mutationFn: (next: boolean) => setPractitionerSuspended(practitionerId, next, reason),
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<PractitionerSuspension | null>(queryKey);
      queryClient.setQueryData<PractitionerSuspension | null>(queryKey, (current) =>
        current
          ? {
              ...current,
              suspendedAt: next ? new Date().toISOString() : null,
              reason: next ? reason.trim() : null,
            }
          : current
      );
      return { previous };
    },
    onSuccess: (result, next, ctx) => {
      if (!result.success) {
        queryClient.setQueryData(queryKey, ctx?.previous);
        toast.error(result.error ?? tc("error"));
        return;
      }
      setDialogOpen(false);
      setReason("");
      toast.success(next ? t("suspendedToast") : t("unsuspendedToast"));
      // The list shows the same state.
      void queryClient.invalidateQueries({ queryKey: ["admin-practitioners"] });
    },
    onError: (_err, _next, ctx) => {
      queryClient.setQueryData(queryKey, ctx?.previous);
      toast.error(tc("error"));
    },
  });

  if (isLoading || !state) {
    return (
      <div className="rounded-[12px] border border-border bg-white p-6 flex justify-center">
        <Spinner size="sm" />
      </div>
    );
  }

  const openConfirm = () => {
    if (!suspended && reason.trim().length < 3) {
      toast.error(t("suspendReasonRequired"));
      return;
    }
    setDialogOpen(true);
  };

  return (
    <div className="rounded-[12px] border border-border bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-[18px] font-medium text-black">{t("suspend")}</h3>
          {suspended && (
            <span className="rounded-full bg-orange-100 px-2.5 py-0.5 text-[12px] font-medium text-orange-700">
              {t("suspendedBadge")}
            </span>
          )}
        </div>
        <Button
          variant={suspended ? "outline" : "destructive"}
          disabled={isPending || !state.available}
          onClick={openConfirm}
        >
          {isPending ? <Spinner size="sm" /> : suspended ? t("unsuspend") : t("suspend")}
        </Button>
      </div>
      {!state.available && <p className="mt-2 text-[14px] text-muted-foreground">{t("suspendUnavailable")}</p>}
      {!suspended && state.available && (
        <label className="mt-3 flex flex-col gap-1.5 text-start">
          <span className="text-[14px] text-black">{t("suspendReasonLabel")}</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            className="rounded-[10px] border border-border-input p-3 text-[14px]"
          />
        </label>
      )}
      {suspended && state.reason && (
        <p className="mt-2 text-[14px] text-black">
          {t("suspendReasonLabel")}: {state.reason}
        </p>
      )}

      <ConfirmDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={
          suspended
            ? t("unsuspendTitle", { name: practitionerName })
            : t("suspendTitle", { name: practitionerName })
        }
        description={suspended ? t("unsuspendBody") : t("suspendBody")}
        confirmLabel={suspended ? t("unsuspend") : t("suspendConfirm")}
        onConfirm={() => toggle(!suspended)}
        destructive={!suspended}
      />
    </div>
  );
}
