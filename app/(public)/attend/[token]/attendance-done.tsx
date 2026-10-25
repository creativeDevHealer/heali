"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { submitAttendanceReview } from "./actions";

/**
 * What a patient sees once a session is confirmed, however it was confirmed:
 * the per-appointment code (/attend) or the therapist's printed card (/scan,
 * signed in or identified by email/phone — client notes 2026-10-25). A review
 * of the therapist on the spot, then Heali's own Google review page.
 */
export function AttendanceDone({ reviewToken }: { reviewToken: string | null }) {
  const t = useTranslations("surveyScan");
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [reviewState, setReviewState] = useState<"idle" | "sending" | "done">("idle");
  const [googleReviewUrl, setGoogleReviewUrl] = useState<string | null>(null);
  const [error, setError] = useState("");

  const submitReview = async () => {
    if (!reviewToken || rating === 0) return;
    setReviewState("sending");
    setError("");
    const result = await submitAttendanceReview(reviewToken, rating, comment);
    if (result.success) {
      setReviewState("done");
      setGoogleReviewUrl(result.googleReviewUrl ?? null);
    } else {
      setReviewState("idle");
      setError(result.error ?? t("scanConfirmError"));
    }
  };

  return (
    <div className="mt-8 flex w-full flex-col items-center">
      <div className="flex size-[88px] items-center justify-center rounded-full bg-[#e0ffed]">
        <div className="flex size-[56px] items-center justify-center rounded-full bg-accent">
          <Check className="size-7 text-white" strokeWidth={3} aria-hidden />
        </div>
      </div>
      <h2 className="mt-5 text-[20px] font-bold text-black">{t("attendDoneTitle")}</h2>
      <p className="mt-2 text-[15px] text-muted-foreground">{t("attendDoneBody")}</p>
      {reviewToken && reviewState !== "done" && (
        <div className="mt-8 w-full border-t border-border pt-6">
          <h3 className="text-[18px] font-semibold">{t("attendRateTitle")}</h3>
          <div className="mt-4 flex justify-center gap-2" role="group" aria-label={t("attendRateTitle")}>
            {[1, 2, 3, 4, 5].map((value) => (
              <button key={value} type="button" onClick={() => setRating(value)} aria-label={t("attendStar", { count: value })} aria-pressed={rating === value} className="rounded p-1 text-[#e8a524] focus-visible:outline-2 focus-visible:outline-primary">
                <Star className={`size-8 ${rating >= value ? "fill-current" : ""}`} />
              </button>
            ))}
          </div>
          <textarea value={comment} onChange={(event) => setComment(event.target.value)} maxLength={2000} rows={3} placeholder={t("attendComment")} className="mt-4 w-full rounded-[6px] border border-border-input bg-white p-3 text-[14px]" />
          <Button className="mt-3 w-full" onClick={() => void submitReview()} disabled={!rating || reviewState === "sending"}>{reviewState === "sending" ? <Spinner size="sm" /> : t("attendSendReview")}</Button>
          {error && <p role="alert" className="mt-2 text-[13px] text-destructive">{error}</p>}
        </div>
      )}
      {reviewState === "done" && <div className="mt-6 flex flex-col items-center gap-3">
        <p className="font-medium">{t("attendReviewThanks")}</p>
        {googleReviewUrl && <a href={googleReviewUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">{t("attendGoogleReview")}</a>}
      </div>}
    </div>
  );
}
