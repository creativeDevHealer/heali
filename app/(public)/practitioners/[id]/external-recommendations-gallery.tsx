"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ExternalRecommendationLightbox } from "@/components/shared/external-recommendation-lightbox";
import type { ExternalRecommendation } from "@/lib/external-recommendations/constants";

/**
 * "Recommendations from elsewhere" on the public profile — client notes
 * 2026-10-25.
 *
 * Admin-approved screenshots the therapist uploaded of recommendations
 * received outside Heali. Kept visibly apart from the verified Heali reviews
 * above it: its own heading, a line saying where these come from, and no stars
 * — nothing here feeds the rating or the review count. Tap a screenshot to see
 * it full size.
 */
export function ExternalRecommendationsGallery({ items }: { items: ExternalRecommendation[] }) {
  const t = useTranslations("profile.externalRecommendations");
  const [index, setIndex] = useState<number | null>(null);

  if (items.length === 0) return null;

  return (
    <section className="mb-10" aria-labelledby="external-recommendations">
      <h2 id="external-recommendations" className="mb-1 text-[20px] font-semibold text-black">
        {t("title")}
      </h2>
      <p className="mb-4 text-[14px] text-muted-foreground">{t("disclaimer")}</p>
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3 lg:grid-cols-5">
        {items.map((item, i) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => setIndex(i)}
              aria-label={t("enlarge", { index: i + 1, count: items.length })}
              className="block aspect-[3/4] w-full overflow-hidden rounded-[8px] border border-[#f4f4f4] bg-white transition-shadow hover:shadow-md"
            >
              {/* Signed URL of a private bucket; see the lightbox. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.url} alt="" loading="lazy" className="size-full object-cover object-top" />
            </button>
          </li>
        ))}
      </ul>
      <ExternalRecommendationLightbox images={items} index={index} onIndexChange={setIndex} />
    </section>
  );
}
