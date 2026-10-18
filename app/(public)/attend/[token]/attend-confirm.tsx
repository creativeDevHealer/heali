"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { confirmAttendanceByToken, submitAttendanceReview } from "./actions";

/** The one button on the signed-out confirmation page, and what follows it. */
export function AttendConfirm({ token }: { token: string }) {
  const t = useTranslations("surveyScan");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [error, setError] = useState("");
  const [reviewToken, setReviewToken] = useState<string | null>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [reviewState, setReviewState] = useState<"idle" | "sending" | "done">("idle");
  const [googleReviewUrl, setGoogleReviewUrl] = useState<string | null>(null);

  const confirm = async () => {
    setState("sending");
    const result = await confirmAttendanceByToken(token);
    if (result.success) {
      setReviewToken(result.reviewToken ?? null);
      setState("done");
    } else {
      setError(result.error ?? t("scanConfirmError"));
      setState("error");
    }
  };

  const submitReview = async () => {
    if (!reviewToken || rating === 0) return;
    setReviewState("sending");
    const result = await submitAttendanceReview(reviewToken, rating, comment);
    if (result.success) {
      setReviewState("done");
      setGoogleReviewUrl(result.googleReviewUrl ?? null);
    } else {
      setReviewState("idle");
      setError(result.error ?? t("scanConfirmError"));
    }
  };

  if (state === "done") {
    return (
      <div className="mt-8 flex flex-col items-center">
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

  return (
    <div className="mt-6 w-full">
      <Button className="h-[48px] w-full text-[16px]" onClick={confirm} disabled={state === "sending"}>
        {state === "sending" ? <Spinner size="sm" /> : t("attendConfirm")}
      </Button>
      {state === "error" && <p className="mt-3 text-[14px] text-destructive">{error}</p>}
    </div>
  );
}
