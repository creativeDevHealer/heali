"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ClipboardCheck, UserX, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { TherapistReport } from "@/lib/bookings/lifecycle";
import {
  approveBooking,
  declineBooking,
  practitionerCancelBooking,
  reportBookingOutcome,
  type RecentBooking,
} from "./actions";
import {
  DASHBOARD_QUERY_KEY,
  patchBookingEverywhere,
  restoreSnapshot,
  type DashboardSnapshot,
} from "./dashboard-cache";

/**
 * The therapist's side of the booking lifecycle (Terms §6, §10.4; Agreement
 * §4.4, §7.2, §8): report what happened to a session the QR didn't verify, or
 * cancel a confirmed one. Owns the two dialogs and the optimistic updates; the
 * page asks it for menu items and renders `dialogs` once.
 */
export function useBookingLifecycleActions() {
  const t = useTranslations("bookingLifecycle.dashboard");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const [reportTarget, setReportTarget] = useState<{ booking: RecentBooking; kind: TherapistReport } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<RecentBooking | null>(null);

  // Reported or cancelled, it no longer waits for a report — wherever it's listed.
  const optimistic = async (bookingId: string, patch: Partial<RecentBooking>) => ({
    snapshot: await patchBookingEverywhere(queryClient, bookingId, patch, { awaitingReport: true }),
  });
  const rollback = (context?: { snapshot?: DashboardSnapshot }) =>
    restoreSnapshot(queryClient, context?.snapshot);

  const report = useMutation({
    mutationFn: (args: { bookingId: string; kind: TherapistReport; note: string }) =>
      reportBookingOutcome(args.bookingId, args.kind, args.note),
    onMutate: ({ bookingId }) =>
      optimistic(bookingId, { lifecycle: "report_pending", canReportOutcome: false, canCancel: false }),
    onError: (err, _args, context) => {
      console.error("[reportBookingOutcome]", err);
      rollback(context);
      toast.error(tCommon("error"));
    },
    onSuccess: (result, _args, context) => {
      if (!result.success) {
        rollback(context);
        toast.error(result.error);
        return;
      }
      toast.success(t("reportSent"));
      setReportTarget(null);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: DASHBOARD_QUERY_KEY }),
  });

  const cancel = useMutation({
    mutationFn: (args: { bookingId: string; reason: string }) =>
      practitionerCancelBooking(args.bookingId, args.reason),
    onMutate: ({ bookingId }) =>
      optimistic(bookingId, {
        status: "canceled",
        lifecycle: "practitioner_canceled",
        canCancel: false,
        canReportOutcome: false,
      }),
    onError: (err, _args, context) => {
      console.error("[practitionerCancelBooking]", err);
      rollback(context);
      toast.error(tCommon("error"));
    },
    onSuccess: (result, _args, context) => {
      if (!result.success) {
        rollback(context);
        toast.error(result.error);
        return;
      }
      toast.success(t("cancelDone"));
      setCancelTarget(null);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: DASHBOARD_QUERY_KEY }),
  });

  /** Extra three-dots items for a row — empty when neither action applies. */
  const menuItemsFor = (booking: RecentBooking) => [
    ...(booking.canReportOutcome
      ? [
          { label: t("reportAttended"), onClick: () => setReportTarget({ booking, kind: "attended" }) },
          { label: t("reportNoShow"), onClick: () => setReportTarget({ booking, kind: "no_show" }) },
        ]
      : []),
    ...(booking.canCancel
      ? [{ label: t("cancelBooking"), onClick: () => setCancelTarget(booking), destructive: true }]
      : []),
  ];

  const dialogs = (
    <>
      {reportTarget && (
        <OutcomeReportDialog
          key={`${reportTarget.booking.id}-${reportTarget.kind}`}
          booking={reportTarget.booking}
          kind={reportTarget.kind}
          isPending={report.isPending}
          onClose={() => setReportTarget(null)}
          onSubmit={(note) =>
            report.mutate({ bookingId: reportTarget.booking.id, kind: reportTarget.kind, note })
          }
        />
      )}
      {cancelTarget && (
        <PractitionerCancelDialog
          key={cancelTarget.id}
          booking={cancelTarget}
          isPending={cancel.isPending}
          onClose={() => setCancelTarget(null)}
          onSubmit={(reason) => cancel.mutate({ bookingId: cancelTarget.id, reason })}
        />
      )}
    </>
  );

  return {
    menuItemsFor,
    openReport: (booking: RecentBooking, kind: TherapistReport) => setReportTarget({ booking, kind }),
    dialogs,
  };
}

/**
 * Approve or decline a request (Terms §5; Agreement §4.2). The row changes and
 * leaves the "waiting for your approval" list at once; an error puts it back.
 * These used to wait for the server and then refetch the whole dashboard.
 */
export function useBookingDecisions() {
  const t = useTranslations("practitioner.core");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();

  const decide = useMutation({
    mutationFn: (args: { bookingId: string; approve: boolean }) =>
      args.approve ? approveBooking(args.bookingId) : declineBooking(args.bookingId),
    onMutate: async ({ bookingId, approve }) => ({
      snapshot: await patchBookingEverywhere(
        queryClient,
        bookingId,
        approve ? { status: "confirmed" } : { status: "declined", canCancel: false },
        { pendingApprovals: true }
      ),
    }),
    onError: (err, _args, context) => {
      console.error("[bookingDecision]", err);
      restoreSnapshot(queryClient, context?.snapshot);
      toast.error(tCommon("error"));
    },
    onSuccess: (result, { approve }, context) => {
      if (!result.success) {
        restoreSnapshot(queryClient, context?.snapshot);
        toast.error(result.error ?? tCommon("error"));
        return;
      }
      toast.success(approve ? t("bookingApproved") : t("bookingDeclined"));
    },
    // The KPI figures move too; re-read the therapist's booking queries only.
    onSettled: () => queryClient.invalidateQueries({ queryKey: DASHBOARD_QUERY_KEY }),
  });

  return {
    approve: (bookingId: string) => decide.mutate({ bookingId, approve: true }),
    decline: (bookingId: string) => decide.mutate({ bookingId, approve: false }),
    isPending: decide.isPending,
  };
}

/**
 * Past confirmed sessions that the QR didn't verify and nobody has reported on
 * yet (Agreement §7.3 — a full and timely report is a condition of payment).
 * Hidden when there are none.
 */
export function AwaitingReportSection({
  bookings,
  onReport,
}: {
  bookings: RecentBooking[];
  onReport: (booking: RecentBooking, kind: TherapistReport) => void;
}) {
  const t = useTranslations("bookingLifecycle.dashboard");
  if (bookings.length === 0) return null;

  return (
    <div className="mb-8 rounded-[12px] border border-[#f2dda0] bg-[#fffaf0] p-5">
      <h2 className="text-[18px] font-semibold text-black">{t("awaitingReportTitle")}</h2>
      <p className="mt-1 mb-4 text-[14px] text-muted-foreground">{t("awaitingReportSubtitle")}</p>
      <ul className="flex flex-col gap-3">
        {bookings.map((b) => (
          <li
            key={b.id}
            className="flex flex-col gap-3 rounded-[10px] border border-border bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="truncate text-[15px] font-medium text-black">{b.patientName}</p>
              <p className="text-[13px] text-muted-foreground">
                {[b.domain, `${b.scheduledDate} ${b.scheduledTime}`].filter(Boolean).join(" · ")}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                size="sm"
                onClick={() => onReport(b, "attended")}
                className="gap-1.5 bg-accent text-black hover:bg-accent/90"
              >
                <ClipboardCheck className="size-4" />
                {t("reportAttended")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onReport(b, "no_show")}
                className="gap-1.5"
              >
                <UserX className="size-4" />
                {t("reportNoShow")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DialogShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const tCommon = useTranslations("common");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-[520px] max-h-[90vh] overflow-y-auto rounded-[20px] bg-white p-6 md:p-8"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-[22px] font-bold text-black">{title}</h2>
          <button type="button" onClick={onClose} aria-label={tCommon("close")}>
            <X className="size-5 text-muted-foreground" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * Terms §6.2 / Agreement §7.2 ("attended") and §8.2 ("no_show"). An attendance
 * report stands in for the QR scan, so it needs a note; a no-show's is optional.
 */
function OutcomeReportDialog({
  booking,
  kind,
  isPending,
  onClose,
  onSubmit,
}: {
  booking: RecentBooking;
  kind: TherapistReport;
  isPending: boolean;
  onClose: () => void;
  onSubmit: (note: string) => void;
}) {
  const t = useTranslations("bookingLifecycle.dashboard");
  const tCommon = useTranslations("common");
  const [note, setNote] = useState("");
  const noteRequired = kind === "attended";
  const canSubmit = !isPending && (!noteRequired || note.trim().length >= 3);

  return (
    <DialogShell
      title={kind === "attended" ? t("reportAttendedTitle") : t("reportNoShowTitle")}
      onClose={onClose}
    >
      <p className="mb-4 text-[15px] text-black">
        {t("reportSession", {
          patient: booking.patientName,
          date: booking.scheduledDate,
          time: booking.scheduledTime,
        })}
      </p>
      <p className="mb-4 rounded-[10px] bg-muted p-3 text-[13px] text-foreground">
        {kind === "attended" ? t("reportAttendedExplainer") : t("reportNoShowExplainer")}
      </p>
      <label className="mb-1 block text-[14px] text-black" htmlFor="outcome-report-note">
        {noteRequired ? t("noteRequiredLabel") : t("noteOptionalLabel")}
      </label>
      <textarea
        id="outcome-report-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={kind === "attended" ? t("attendedNotePlaceholder") : t("noShowNotePlaceholder")}
        maxLength={1000}
        className="mb-5 min-h-[90px] w-full resize-none rounded-[10px] border border-border-input px-3 py-2 text-[14px] outline-none focus:border-primary"
      />
      <div className="flex gap-3">
        <Button onClick={() => onSubmit(note)} disabled={!canSubmit} className="flex-1">
          {isPending ? <Spinner size="sm" /> : t("sendReport")}
        </Button>
        <Button variant="outline" onClick={onClose} className="flex-1">
          {tCommon("cancel")}
        </Button>
      </div>
    </DialogShell>
  );
}

/** Terms §10.4 / Agreement §4.4, §8.3 — full refund to the patient, no payment to the therapist. */
function PractitionerCancelDialog({
  booking,
  isPending,
  onClose,
  onSubmit,
}: {
  booking: RecentBooking;
  isPending: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const t = useTranslations("bookingLifecycle.dashboard");
  const [reason, setReason] = useState("");
  const canSubmit = !isPending && reason.trim().length >= 3;

  return (
    <DialogShell title={t("cancelTitle")} onClose={onClose}>
      <p className="mb-4 text-[15px] text-black">
        {t("cancelBody", {
          patient: booking.patientName,
          date: booking.scheduledDate,
          time: booking.scheduledTime,
        })}
      </p>
      <p className="mb-4 rounded-[10px] border border-destructive/30 bg-destructive/5 p-3 text-[13px] text-foreground">
        {t("cancelConsequences")}
      </p>
      <label className="mb-1 block text-[14px] text-black" htmlFor="practitioner-cancel-reason">
        {t("cancelReasonLabel")}
      </label>
      <textarea
        id="practitioner-cancel-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t("cancelReasonPlaceholder")}
        maxLength={1000}
        className="mb-1 min-h-[90px] w-full resize-none rounded-[10px] border border-border-input px-3 py-2 text-[14px] outline-none focus:border-primary"
      />
      <p className="mb-5 text-[13px] text-muted-foreground">{t("cancelReasonHint")}</p>
      <div className="flex gap-3">
        <Button onClick={() => onSubmit(reason)} disabled={!canSubmit} variant="destructive" className="flex-1">
          {isPending ? <Spinner size="sm" /> : t("cancelConfirm")}
        </Button>
        <Button variant="outline" onClick={onClose} className="flex-1">
          {t("keepBooking")}
        </Button>
      </div>
    </DialogShell>
  );
}
