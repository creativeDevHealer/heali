"use client";

import { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Star, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { fetchSurveyBooking, submitReview, type SurveyBookingInfo } from "./actions";
import { TestimonialPrompt } from "./testimonial-prompt";

const RATING_LABEL_KEYS = [
  "ratingVeryBad",
  "ratingPoor",
  "ratingAverage",
  "ratingVeryGood",
  "ratingLoved",
] as const;

export default function SurveyPage() {
  const t = useTranslations("surveyScan");
  const params = useParams();
  const bookingId = params.bookingId as string;

  const [bookingInfo, setBookingInfo] = useState<SurveyBookingInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [rating, setRating] = useState(0);
  // #58 — step 2 of the flow: rate Heali itself. Both ratings submit together.
  const [step, setStep] = useState<1 | 2>(1);
  const [healiRating, setHealiRating] = useState(0);
  const [healiComment, setHealiComment] = useState("");
  const [comment, setComment] = useState("");
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    async function load() {
      const info = await fetchSurveyBooking(bookingId);
      if (!info) {
        setNotFound(true);
      } else {
        setBookingInfo(info);
      }
      setIsLoading(false);
    }
    load();
  }, [bookingId]);

  const handleSubmit = async () => {
    if (rating === 0) {
      toast.error(t("errorSelectRating"));
      return;
    }
    setIsSubmitting(true);
    const result = await submitReview(
      bookingId,
      rating,
      comment,
      isAnonymous,
      healiRating || undefined,
      healiComment
    );
    if (result.success) {
      setSubmitted(true);
    } else {
      toast.error(result.error);
    }
    setIsSubmitting(false);
  };

  // #58 step 2 — platform feedback, admin-only. Skippable: the therapist
  // rating from step 1 is the part that must not be lost.
  if (step === 2 && !submitted) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
        <div className="w-full max-w-[560px] rounded-[16px] bg-white p-6 shadow-lg">
          <h1 className="text-[24px] font-bold text-black mb-2">
            {t("healiTitle")}
          </h1>
          <p className="text-[15px] text-muted-foreground mb-6">
            {t("healiSubtitle")}
          </p>

          <div className="flex flex-wrap gap-3 mb-6">
            {RATING_LABEL_KEYS.map((labelKey, i) => {
              const value = 5 - i; // RTL: best first
              return (
                <button
                  key={value}
                  onClick={() => setHealiRating(value)}
                  className={`flex flex-col items-center gap-1.5 w-[100px] py-3 rounded-[8px] border transition-colors ${
                    healiRating === value
                      ? "border-[#f5a623] bg-[#fff8e7]"
                      : "border-[#cddbdb] bg-white hover:bg-muted/5"
                  }`}
                >
                  <Star
                    className={`size-[32px] ${
                      healiRating === value
                        ? "fill-[#f5a623] text-[#f5a623]"
                        : "fill-gray-200 text-gray-200"
                    }`}
                  />
                  <span className="text-[13px] text-black">{t(labelKey)}</span>
                </button>
              );
            })}
          </div>

          <textarea
            value={healiComment}
            onChange={(e) => setHealiComment(e.target.value)}
            placeholder={t("healiCommentPlaceholder")}
            className="w-full min-h-[100px] rounded-[10px] border border-[#cddbdb] bg-white px-3 py-2 text-[14px] resize-none mb-4"
          />

          <Button
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="w-full h-[48px] bg-accent text-black text-[16px]"
          >
            {isSubmitting ? <Spinner size="sm" /> : t("submitRating")}
          </Button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="mt-3 w-full text-[14px] text-muted-foreground hover:underline"
          >
            {t("skipTherapistOnly")}
          </button>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return <div className="flex min-h-screen items-center justify-center"><Spinner /></div>;
  }

  if (notFound) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <div className="text-center">
          <h1 className="text-[24px] font-bold text-black mb-2">{t("unavailableTitle")}</h1>
          <p className="text-[16px] text-muted-foreground">{t("unavailableDescription")}</p>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4 py-10">
        <div className="flex w-full flex-col items-center text-center max-w-[520px]">
          <div className="size-[120px] rounded-full bg-[#e0ffed] flex items-center justify-center mb-6">
            <div className="size-[70px] rounded-full bg-accent flex items-center justify-center">
              <Check className="size-8 text-white" strokeWidth={3} />
            </div>
          </div>
          <h1 className="text-[24px] font-bold text-black mb-3">{t("thanksTitle")}</h1>
          <p className="text-[16px] text-muted-foreground">{t("thanksDescription")}</p>
          {/* Client notes 2026-09-28 §3 — ask for a testimonial for the site */}
          {bookingInfo?.canShareTestimonial && (
            <TestimonialPrompt bookingId={bookingId} defaultName={bookingInfo.patientFirstName} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-[600px] rounded-[16px] bg-white p-6 md:p-8 shadow-lg">
        <h1 className="text-[22px] md:text-[26px] font-semibold text-black mb-2">
          {t("experienceWith", { name: bookingInfo?.practitionerName ?? "" })}
        </h1>
        <p className="text-[16px] text-muted-foreground mb-6">
          {bookingInfo?.domain} · {bookingInfo?.scheduledDate}
        </p>

        {/* Star rating */}
        <div className="flex flex-wrap gap-3 mb-6">
          {RATING_LABEL_KEYS.map((labelKey, i) => {
            const value = 5 - i; // RTL: best first
            return (
              <button
                key={value}
                onClick={() => setRating(value)}
                className={`flex flex-col items-center gap-1.5 w-[100px] py-3 rounded-[8px] border transition-colors ${
                  rating === value
                    ? "border-[#f5a623] bg-[#fff8e7]"
                    : "border-[#cddbdb] bg-white hover:bg-muted/5"
                }`}
              >
                <Star
                  className={`size-[32px] ${
                    rating === value
                      ? "fill-[#f5a623] text-[#f5a623]"
                      : "fill-gray-200 text-gray-200"
                  }`}
                />
                <span className="text-[13px] text-black">{t(labelKey)}</span>
              </button>
            );
          })}
        </div>

        {/* Comment */}
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={t("commentPlaceholder")}
          className="w-full min-h-[120px] rounded-[10px] border border-[#cddbdb] bg-white px-3 py-2 text-[14px] resize-none mb-4"
        />

        {/* Anonymous toggle */}
        <label className="flex items-center gap-2 mb-6 cursor-pointer">
          <input
            type="checkbox"
            checked={isAnonymous}
            onChange={(e) => setIsAnonymous(e.target.checked)}
            className="size-[20px] rounded accent-primary"
          />
          <span className="text-[14px] text-black">{t("sendAnonymously")}</span>
        </label>

        {/* #58 — step 1 hands off to the Heali rating rather than posting */}
        <Button
          onClick={() => setStep(2)}
          disabled={rating === 0}
          className="w-full h-[48px] bg-accent text-black text-[16px]"
        >
          {t("continue")}
        </Button>
      </div>
    </div>
  );
}
