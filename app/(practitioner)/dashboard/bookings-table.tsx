"use client";

import { useTranslations } from "next-intl";
import { Check, ChevronLeft, ChevronRight, MoreVertical, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { ThreeDotsMenu } from "@/components/shared/three-dots-menu";
import { MinorBookingDetails } from "@/components/shared/minor-booking-details";
import { BookingLifecycleBadge } from "@/components/shared/booking-lifecycle-badge";
import type { DashboardBooking } from "./kpi-actions";
import type { useBookingDecisions, useBookingLifecycleActions } from "./booking-lifecycle-actions";

type Decisions = ReturnType<typeof useBookingDecisions>;
type LifecycleActions = ReturnType<typeof useBookingLifecycleActions>;

/** YYYY-MM-DD → DD/MM/YYYY, the date format of the Figma tables (18.1, 18.3). */
export function displayDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
}

/**
 * The therapist's booking table — the dashboard's KPI drill-down (PRD §10) and
 * My Patients (UI 18.3) render the same rows, so they read the same.
 */
export function DashboardBookingsTable({
  rows,
  amountLabel,
  showPayout,
  decisions,
  lifecycleActions,
  onShowAttendanceQr,
}: {
  rows: DashboardBooking[];
  amountLabel: string;
  /** The payout column — what Heali pays for the session, and whether it has. */
  showPayout: boolean;
  decisions: Decisions;
  lifecycleActions?: LifecycleActions;
  /** Shows the per-session attendance code (client, 2026-10-06). */
  onShowAttendanceQr?: (bookingId: string, patientName: string) => void;
}) {
  const t = useTranslations("practitioner");
  const tDash = useTranslations("practitionerPlus.dashboard");
  const tOptions = useTranslations("bookingOptions");
  const tQr = useTranslations("practitionerPlus.attendanceQr");

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[14px]">
        <thead>
          <tr className="border-b border-border text-[13px] text-muted-foreground">
            <th scope="col" className="text-right py-3 pe-4 font-medium">{t("core.colPatientName")}</th>
            <th scope="col" className="text-right py-3 pe-4 font-medium">{t("core.colTreatmentType")}</th>
            <th scope="col" className="text-right py-3 pe-4 font-medium">{t("core.colDate")}</th>
            <th scope="col" className="text-right py-3 pe-4 font-medium">{t("core.colStatus")}</th>
            <th scope="col" className="text-right py-3 pe-4 font-medium">{amountLabel}</th>
            {showPayout && (
              <th scope="col" className="text-right py-3 pe-4 font-medium">{tDash("colPayout")}</th>
            )}
            <th scope="col" className="py-3 w-[40px]">
              <span className="sr-only">{tDash("colActions")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => {
            // Only a request waiting on the therapist can be answered;
            // approveBooking refuses anything else.
            const canDecide = b.status === "pending_approval";
            // An approved session that hasn't happened yet is the one the
            // therapist shows a code for at the end of the treatment.
            const attendanceItems =
              b.status === "confirmed" && onShowAttendanceQr
                ? [
                    {
                      label: tQr("menuItem"),
                      onClick: () => onShowAttendanceQr(b.id, b.patientName),
                    },
                  ]
                : [];
            const lifecycleItems = [...attendanceItems, ...(lifecycleActions?.menuItemsFor(b) ?? [])];
            return (
              <tr key={b.id} className="border-b border-border/50 last:border-0">
                <td className="py-3 pe-4">
                  <div className="flex items-center gap-2">
                    <div
                      aria-hidden
                      className="size-[32px] rounded-full bg-muted flex items-center justify-center text-[12px] font-medium text-muted-foreground shrink-0"
                    >
                      {b.patientName[0]}
                    </div>
                    <div className="flex flex-col">
                      <span className="text-black">{b.patientName}</span>
                      {/* Terms §4 — booked by a parent/guardian for a minor */}
                      {b.minor && <MinorBookingDetails minor={b.minor} />}
                    </div>
                  </div>
                </td>
                <td className="py-3 pe-4 text-[#666]">{b.domain}</td>
                <td className="py-3 pe-4 text-black whitespace-nowrap">
                  {displayDate(b.scheduledDate)}
                  <span className="block text-[12px] text-muted-foreground">
                    {b.scheduledTime}
                    {/* Terms §4 — the session length snapshotted at booking */}
                    {b.durationMinutes
                      ? ` · ${tOptions("minutesValue", { minutes: b.durationMinutes })}`
                      : ""}
                  </span>
                </td>
                <td className="py-3 pe-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={b.status} />
                    <BookingLifecycleBadge label={b.lifecycle} />
                  </div>
                </td>
                <td className="py-3 pe-4 text-black">₪{b.price.toLocaleString()}</td>
                {showPayout && (
                  <td className="py-3 pe-4">
                    {b.payout === null ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <span className="flex flex-col">
                        <span className="text-black">₪{b.payout.toLocaleString()}</span>
                        <span
                          className={`text-[12px] ${b.paidOutAt ? "text-[#0d8a27]" : "text-[#9A6700]"}`}
                        >
                          {b.paidOutAt ? tDash("payoutPaid") : tDash("payoutPending")}
                        </span>
                      </span>
                    )}
                  </td>
                )}
                <td className="py-3">
                  {canDecide ? (
                    <ThreeDotsMenu
                      items={[
                        { label: t("core.approveBooking"), onClick: () => decisions.approve(b.id) },
                        {
                          label: t("core.declineBooking"),
                          onClick: () => decisions.decline(b.id),
                          destructive: true,
                        },
                      ]}
                    />
                  ) : lifecycleItems.length > 0 ? (
                    <ThreeDotsMenu items={lifecycleItems} />
                  ) : (
                    <MoreVertical aria-hidden className="size-4 text-muted-foreground opacity-30" />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Previous / next through a server-paginated list. Hidden when it all fits. */
export function Pager({
  page,
  pageSize,
  total,
  onPage,
  isFetching,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  isFetching?: boolean;
}) {
  const t = useTranslations("practitionerPlus.pager");
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    // Previous first in DOM = visual right in RTL, pointing right (back).
    <nav aria-label={t("label")} className="mt-4 flex items-center justify-center gap-3">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onPage(page - 1)}
        disabled={page <= 1 || isFetching}
        aria-label={t("previous")}
      >
        <ChevronRight className="size-4" aria-hidden />
      </Button>
      <span className="text-[14px] text-muted-foreground" aria-live="polite">
        {t("status", { page, pages })}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onPage(page + 1)}
        disabled={page >= pages || isFetching}
        aria-label={t("next")}
      >
        <ChevronLeft className="size-4" aria-hidden />
      </Button>
    </nav>
  );
}

/**
 * Every request waiting for the therapist's answer, whatever the filters —
 * Terms §5.2 lets a request lapse after 24 hours, so none may slip out of view
 * the way they did when they had to be among the ten latest bookings.
 */
export function PendingApprovalsSection({
  bookings,
  decisions,
}: {
  bookings: DashboardBooking[];
  decisions: Decisions;
}) {
  const t = useTranslations("practitioner.core");
  const tDash = useTranslations("practitionerPlus.dashboard");
  const tOptions = useTranslations("bookingOptions");
  if (bookings.length === 0) return null;

  return (
    <section
      aria-labelledby="pending-approvals-title"
      className="mb-8 rounded-[12px] border border-[#AD80FF]/40 bg-[#F0E9FD]/50 p-5"
    >
      <h2 id="pending-approvals-title" className="text-[18px] font-semibold text-black">
        {tDash("pendingApprovalsTitle", { count: bookings.length })}
      </h2>
      <p className="mt-1 mb-4 text-[14px] text-muted-foreground">{tDash("pendingApprovalsSubtitle")}</p>
      <ul className="flex flex-col gap-3">
        {bookings.map((b) => (
          <li
            key={b.id}
            className="flex flex-col gap-3 rounded-[10px] border border-border bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="truncate text-[15px] font-medium text-black">{b.patientName}</p>
              <p className="text-[13px] text-muted-foreground">
                {[
                  b.domain,
                  `${displayDate(b.scheduledDate)} ${b.scheduledTime}`,
                  b.durationMinutes ? tOptions("minutesValue", { minutes: b.durationMinutes }) : "",
                  `₪${b.price.toLocaleString()}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {b.minor && <MinorBookingDetails minor={b.minor} className="mt-1" />}
            </div>
            {/* Only a booking in pending_practitioner_approval can be
                answered — approveBooking and declineBooking refuse the rest. */}
            {b.status === "pending_approval" && (
              <div className="flex shrink-0 gap-2">
                <Button
                  size="sm"
                  onClick={() => decisions.approve(b.id)}
                  disabled={decisions.isPending}
                  className="gap-1.5 bg-accent text-black hover:bg-accent/90"
                >
                  <Check className="size-4" aria-hidden />
                  {t("approveBooking")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => decisions.decline(b.id)}
                  disabled={decisions.isPending}
                  className="gap-1.5"
                >
                  <X className="size-4" aria-hidden />
                  {t("declineBooking")}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
