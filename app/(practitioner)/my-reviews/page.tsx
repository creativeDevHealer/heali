"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shared/empty-state";
import { fetchMyReviews } from "./actions";
import { ExternalRecommendationsSection } from "./external-recommendations-section";
import { NARROW_COLUMN, PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";

/** Dates follow the active UI language, not the Hebrew-first default. */
function formatReviewDate(iso: string, locale: string) {
  return new Date(iso).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function Stars({ rating }: { rating: number }) {
  const t = useTranslations("practitioner");

  return (
    <div className="flex items-center gap-0.5" aria-label={t("reviews.starsAria", { rating })}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`size-4 ${
            n <= rating ? "fill-[#f5a623] text-[#f5a623]" : "fill-gray-200 text-gray-200"
          }`}
        />
      ))}
    </div>
  );
}

/**
 * My Reviews — therapist notes #32 (and #56, which puts it in the nav).
 *
 * Reviews are anonymous to the therapist by design, and only appear once an
 * admin has approved them, so nothing here is actionable — it's a read-only
 * record sorted newest first.
 */
export default function MyReviewsPage() {
  const t = useTranslations("practitioner");
  const locale = useLocale();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["my-reviews"],
    queryFn: fetchMyReviews,
  });

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("reviews.loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">
          {t("core.retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
      <div className={NARROW_COLUMN}>
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">
        {t("reviews.title")}
      </h1>
      <p className="text-[15px] text-muted-foreground mb-6">
        {t("reviews.subtitle")}
      </p>

      {data.totalReviews > 0 && (
        <div className="mb-8 flex items-center gap-3 rounded-[12px] border border-border bg-white p-5">
          <Star className="size-6 fill-[#f5a623] text-[#f5a623]" />
          <span className="text-[22px] font-semibold text-black">{data.averageRating}</span>
          <span className="text-[15px] text-muted-foreground">
            · {t("reviews.reviewCount", { count: data.totalReviews })}
          </span>
        </div>
      )}

      {data.reviews.length === 0 ? (
        <EmptyState
          title={t("reviews.emptyTitle")}
          description={t("reviews.emptyDescription")}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {data.reviews.map((review) => (
            <div key={review.id} className="rounded-[12px] border border-border bg-white p-4">
              <div className="flex items-center justify-between gap-3 mb-2">
                <Stars rating={review.rating} />
                <span className="text-[13px] text-[#9F9F9F]">
                  {formatReviewDate(review.createdAt, locale)}
                </span>
              </div>
              {review.comment && (
                <p className="text-[15px] leading-6 text-foreground">{review.comment}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Client notes 2026-10-25 — screenshots of recommendations from
          elsewhere, so a new therapist doesn't start with an empty page. */}
      <ExternalRecommendationsSection />
      </div>
    </div>
  );
}
