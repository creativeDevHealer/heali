"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { BookingItem } from "./actions";

/** PRD §9.5 — the cancel button asks why. Keys into `bookingLifecycle.myTreatments`. */
const REASONS = [
  { value: "schedule_change", labelKey: "reasonScheduleChange" },
  { value: "no_longer_needed", labelKey: "reasonNoLongerNeeded" },
  { value: "health", labelKey: "reasonHealth" },
  { value: "other_therapist", labelKey: "reasonOtherTherapist" },
  { value: "other", labelKey: "reasonOther" },
] as const;

type ReasonValue = (typeof REASONS)[number]["value"];

/**
 * The patient's cancel dialog — Terms of Use §10 and PRD §9.5.
 *
 * Asks for a reason, and says plainly what cancelling costs: nothing until 24
 * hours before a confirmed session; after that, the full price or the package
 * session (§10.2), which the patient has to tick to accept. `late` can also be
 * forced on by the server — a page left open across the 24-hour mark still
 * says "free", and the server's answer is what counts.
 */
export function CancelBookingDialog({
  booking,
  late,
  isPending,
  onConfirm,
  onClose,
}: {
  booking: BookingItem;
  late: boolean;
  isPending: boolean;
  onConfirm: (args: { reason: string; acceptLateCharge: boolean }) => void;
  onClose: () => void;
}) {
  const t = useTranslations("bookingLifecycle.myTreatments");
  const tCommon = useTranslations("common");
  const [reason, setReason] = useState<ReasonValue | null>(null);
  const [details, setDetails] = useState("");
  const [accepted, setAccepted] = useState(false);

  const reasonLabel = reason ? t(REASONS.find((r) => r.value === reason)!.labelKey) : "";
  const detailsMissing = reason === "other" && details.trim().length < 3;
  const canSubmit = Boolean(reason) && !detailsMissing && (!late || accepted) && !isPending;

  const submit = () => {
    if (!canSubmit) return;
    // Stored as the patient wrote it, for whoever reads the booking later.
    const text = [reasonLabel, details.trim()].filter(Boolean).join(" — ");
    onConfirm({ reason: text, acceptLateCharge: late && accepted });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-booking-title"
        className="w-full max-w-[520px] max-h-[90vh] overflow-y-auto rounded-[20px] bg-white p-6 md:p-8"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="cancel-booking-title" className="text-[22px] font-bold text-black">
            {t("cancelDialogTitle")}
          </h2>
          <button type="button" onClick={onClose} aria-label={tCommon("close")}>
            <X className="size-5 text-muted-foreground" />
          </button>
        </div>

        <p className="mb-4 text-[15px] text-black">
          {t("cancelDialogBody", {
            name: booking.practitionerName,
            date: booking.scheduledDate,
            time: booking.scheduledTime.slice(0, 5),
          })}
        </p>

        {late ? (
          <div className="mb-5 rounded-[10px] border border-[#f2dda0] bg-[#fff4d6] p-4">
            <p className="mb-1 flex items-center gap-2 text-[15px] font-semibold text-[#9a6700]">
              <AlertTriangle className="size-4 shrink-0" />
              {t("lateWarningTitle")}
            </p>
            <p className="text-[14px] text-[#5c4a00]">
              {booking.usesPackage
                ? t("lateWarningPackage")
                : t("lateWarningPrivate", { price: booking.price })}
            </p>
            <label className="mt-3 flex items-start gap-2 text-[14px] text-black">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
                className="mt-1 size-4 shrink-0 accent-primary"
              />
              <span>{t("lateAcknowledge")}</span>
            </label>
          </div>
        ) : (
          <p className="mb-5 rounded-[10px] bg-[#e0ffed] p-3 text-[14px] text-[#0d5a1f]">
            {booking.isPendingApproval ? t("withdrawRequestNote") : t("freeCancelNote")}
          </p>
        )}

        <fieldset className="mb-4">
          <legend className="mb-2 text-[14px] font-medium text-black">{t("reasonLabel")}</legend>
          <div className="flex flex-col gap-2">
            {REASONS.map((r) => (
              <label
                key={r.value}
                className={`flex cursor-pointer items-center gap-2 rounded-[10px] border px-3 py-2.5 text-[14px] transition-colors ${
                  reason === r.value ? "border-primary bg-primary/5" : "border-border-input"
                }`}
              >
                <input
                  type="radio"
                  name="cancel-reason"
                  value={r.value}
                  checked={reason === r.value}
                  onChange={() => setReason(r.value)}
                  className="size-4 accent-primary"
                />
                {t(r.labelKey)}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="mb-1 block text-[14px] text-black" htmlFor="cancel-reason-details">
          {reason === "other" ? t("reasonDetailsRequiredLabel") : t("reasonDetailsLabel")}
        </label>
        <textarea
          id="cancel-reason-details"
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder={t("reasonDetailsPlaceholder")}
          maxLength={500}
          className="mb-5 min-h-[80px] w-full resize-none rounded-[10px] border border-border-input px-3 py-2 text-[14px] outline-none focus:border-primary"
        />

        <div className="flex gap-3">
          <Button onClick={submit} disabled={!canSubmit} variant="destructive" className="flex-1">
            {isPending ? <Spinner size="sm" /> : late ? t("confirmLateCancel") : t("confirmCancel")}
          </Button>
          <Button variant="outline" onClick={onClose} className="flex-1">
            {t("keepBooking")}
          </Button>
        </div>
      </div>
    </div>
  );
}
