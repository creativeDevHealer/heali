"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Star, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { fetchMyReviews } from "../my-reviews/actions";

/**
 * The ratings line on My Clinic — therapist note #32.
 *
 * "A single line showing the therapist's average rating and total review count:
 *  4.8 · 23 reviews. Clicking it opens a modal with all reviews."
 *
 * Three rules from the note are enforced by the data layer it reads
 * (`fetchMyReviews`), not here: only admin-approved reviews are returned, the
 * author is anonymous, and the list is newest first. This component only
 * decides whether to render at all — the note says the widget appears once the
 * therapist has at least one review, so a therapist with none sees nothing
 * rather than an empty "0.0 · 0 reviews".
 */
export function RatingsWidget() {
  const t = useTranslations("practitioner.reviews");
  const locale = useLocale();
  const [isOpen, setIsOpen] = useState(false);

  const { data } = useQuery({
    queryKey: ["my-reviews-summary"],
    queryFn: fetchMyReviews,
  });

  if (!data || data.totalReviews === 0) return null;

  const dateLocale = locale === "he" ? "he-IL" : "en-GB";

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-white px-4 py-2 text-[15px] transition-colors hover:border-primary"
      >
        <Star className="size-4 fill-[#F5B301] text-[#F5B301]" />
        <span className="font-semibold text-black tabular-nums">
          {data.averageRating.toFixed(1)}
        </span>
        <span className="text-muted-foreground">·</span>
        <span className="text-muted-foreground">
          {t("reviewCount", { count: data.totalReviews })}
        </span>
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
          onClick={() => setIsOpen(false)}
          role="presentation"
        >
          <div
            className="flex max-h-[80vh] w-full max-w-[560px] flex-col rounded-[16px] bg-white"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={t("modalTitle")}
          >
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <h2 className="text-[18px] font-semibold text-black">{t("modalTitle")}</h2>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label={t("close")}
                className="text-muted-foreground transition-colors hover:text-black"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="flex flex-col gap-3 overflow-y-auto px-6 py-4">
              {data.reviews.length === 0 ? (
                <Spinner size="sm" />
              ) : (
                data.reviews.map((r) => (
                  <article key={r.id} className="rounded-[12px] border border-border p-4">
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-0.5" aria-label={`${r.rating}/5`}>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star
                            key={n}
                            className={`size-4 ${
                              n <= r.rating
                                ? "fill-[#F5B301] text-[#F5B301]"
                                : "text-border-input"
                            }`}
                          />
                        ))}
                      </div>
                      <time className="text-[13px] text-muted-foreground">
                        {new Date(r.createdAt).toLocaleDateString(dateLocale)}
                      </time>
                    </div>
                    {r.comment && (
                      <p className="text-[14px] leading-relaxed text-black">{r.comment}</p>
                    )}
                    {/* The note asks for no name or identifier at all. */}
                    <p className="mt-2 text-[13px] text-muted-foreground">{t("anonymous")}</p>
                  </article>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
