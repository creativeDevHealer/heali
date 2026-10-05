"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Star } from "lucide-react";
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { fetchPractitionerReviews, type PractitionerReview } from "./actions";

/** One "view all" request; the action caps a page at 50. */
const PAGE_SIZE = 50;
/** Enough for any one therapist without letting a single click run unbounded. */
const MAX_PAGES = 20;

/**
 * The reviews block of the public profile — client notes 2026-10-04 §3.
 *
 * "צפייה בכל התגובות" used to be a button with no handler. The page renders
 * the first few reviews on the server (they're part of what search engines
 * read); the button loads every approved review through TanStack Query and
 * shows them in place, and toggles back.
 */
export function ReviewsSection({
  practitionerId,
  initialReviews,
  total,
}: {
  practitionerId: string;
  initialReviews: PractitionerReview[];
  /** Approved reviews in all — the heading count, and whether there's more to show. */
  total: number;
}) {
  const t = useTranslations("profile");
  const tFix = useTranslations("discoveryFix");
  const dateLocale = useLocale() === "en" ? "en-GB" : "he-IL";
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [isLoadingAll, setIsLoadingAll] = useState(false);

  const allReviewsQuery = {
    queryKey: ["practitioner-reviews", practitionerId, "all"],
    queryFn: async () => {
      const collected: PractitionerReview[] = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        const result = await fetchPractitionerReviews(practitionerId, {
          offset: collected.length,
          limit: PAGE_SIZE,
        });
        collected.push(...result.reviews);
        if (result.reviews.length < PAGE_SIZE || collected.length >= result.total) break;
      }
      return collected;
    },
    staleTime: 5 * 60 * 1000,
  };
  // Read from the cache the click below fills.
  const { data: allReviews } = useQuery({ ...allReviewsQuery, enabled: expanded });

  const hasMore = total > initialReviews.length;
  const shown = expanded && allReviews ? allReviews : initialReviews;

  const toggle = async () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setIsLoadingAll(true);
    try {
      await queryClient.fetchQuery(allReviewsQuery);
      setExpanded(true);
    } catch {
      // What's on screen stays; say why nothing more appeared.
      toast.error(tFix("reviewsLoadFailed"));
    } finally {
      setIsLoadingAll(false);
    }
  };

  return (
    <section className="mb-10" id="reviews">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-[20px] font-semibold text-black">
          {t("comments")} ({total})
        </h2>
        {hasMore && (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={expanded}
            aria-controls="reviews-list"
            disabled={isLoadingAll}
            className="inline-flex items-center gap-2 text-[16px] font-light text-primary hover:underline disabled:opacity-60"
          >
            {isLoadingAll && <Spinner size="sm" />}
            {expanded ? tFix("showFewerReviews") : t("viewAllComments")}
          </button>
        )}
      </div>

      {shown.length > 0 ? (
        <div id="reviews-list" className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {shown.map((review) => (
            <div key={review.id} className="rounded-[8px] border border-[#f4f4f4] bg-white p-5">
              <div className="flex items-center gap-3 mb-3">
                <div className="size-[42px] rounded-full bg-muted/20 flex items-center justify-center text-[16px] font-medium text-muted-foreground">
                  {review.reviewerName[0]}
                </div>
                <div>
                  <p className="text-[16px] text-black">{review.reviewerName}</p>
                  <p className="text-[14px] text-[#9f9f9f]">
                    {new Date(review.createdAt).toLocaleDateString(dateLocale)}
                  </p>
                </div>
              </div>
              <div className="flex gap-0.5 mb-2" aria-label={tFix("ratingOutOfFive", { rating: review.rating })}>
                {Array.from({ length: 5 }, (_, i) => (
                  <Star
                    key={i}
                    aria-hidden
                    className={`size-[15px] ${
                      i < review.rating ? "fill-[#f5a623] text-[#f5a623]" : "fill-gray-200 text-gray-200"
                    }`}
                  />
                ))}
              </div>
              <p className={`text-[14px] font-light text-[#9f9f9f] ${expanded ? "" : "line-clamp-3"}`}>
                {review.comment}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[16px] text-muted-foreground">{t("noComments")}</p>
      )}
    </section>
  );
}
