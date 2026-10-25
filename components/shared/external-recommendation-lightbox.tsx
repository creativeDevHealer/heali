"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/**
 * Full-size view of an external recommendation screenshot — client notes
 * 2026-10-25. Shared by the public profile, the therapist's "My reviews" and
 * the admin moderation tab, so a screenshot is read the same way everywhere.
 *
 * Phone screenshots are tall: the image is fitted to the viewport height
 * (object-contain), never cropped. Previous/next step through `images`; in RTL
 * "previous" sits on the right and the arrow keys follow the reading direction.
 */
export function ExternalRecommendationLightbox({
  images,
  index,
  onIndexChange,
}: {
  images: { id: string; url: string }[];
  /** The open image, or null when closed. */
  index: number | null;
  onIndexChange: (index: number | null) => void;
}) {
  const t = useTranslations("profile.externalRecommendations");
  const current = index === null ? null : images[index];
  const count = images.length;

  const step = (delta: number) => {
    if (index === null || count < 2) return;
    onIndexChange((index + delta + count) % count);
  };

  return (
    <Dialog open={current != null} onOpenChange={(open) => !open && onIndexChange(null)}>
      <DialogContent
        className="max-w-[calc(100%_-_1rem)] gap-3 p-3 pt-12 sm:max-w-[560px] sm:p-4 sm:pt-12"
        onKeyDown={(e) => {
          // Reading direction: in RTL the left arrow moves forward.
          const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
          if (e.key === "ArrowLeft") step(rtl ? 1 : -1);
          if (e.key === "ArrowRight") step(rtl ? -1 : 1);
        }}
      >
        <DialogTitle className="sr-only">{t("lightboxTitle")}</DialogTitle>
        <DialogDescription className="sr-only">{t("disclaimer")}</DialogDescription>
        {current && (
          // Signed storage URLs aren't in next/image's remotePatterns (public
          // objects only), and there's nothing to optimise in a screenshot.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={current.url}
            alt={t("imageAlt", { index: (index ?? 0) + 1, count })}
            className="mx-auto max-h-[75dvh] w-auto max-w-full rounded-[12px] object-contain"
          />
        )}
        {count > 1 && (
          <div className="flex items-center justify-between gap-3">
            {/* First in DOM = visual right in RTL = "previous". */}
            <button
              type="button"
              onClick={() => step(-1)}
              aria-label={t("previous")}
              className="flex size-11 items-center justify-center rounded-full border border-border bg-white text-black hover:bg-muted"
            >
              <ChevronRight className="size-5 ltr:rotate-180" aria-hidden />
            </button>
            <span className="text-[14px] text-muted-foreground" dir="ltr">
              {(index ?? 0) + 1} / {count}
            </span>
            <button
              type="button"
              onClick={() => step(1)}
              aria-label={t("next")}
              className="flex size-11 items-center justify-center rounded-full border border-border bg-white text-black hover:bg-muted"
            >
              <ChevronLeft className="size-5 ltr:rotate-180" aria-hidden />
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
