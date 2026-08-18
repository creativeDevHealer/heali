"use client";

import Image from "next/image";
import { Play } from "lucide-react";
import { useTranslations } from "next-intl";

/** Placeholder testimonials until the client supplies the real ones; the name
 *  and quote are copy, so they come from the message files like everything the
 *  reader sees. */
const TESTIMONIALS = [
  { id: 1, tall: true,  image: "/images/testimonials/testimonial-1.jpg" },
  { id: 2, tall: false, image: "/images/testimonials/testimonial-2.jpg" },
  { id: 3, tall: true,  image: "/images/testimonials/testimonial-3.jpg" },
  { id: 4, tall: false, image: "/images/testimonials/testimonial-4.jpg" },
  { id: 5, tall: true,  image: "/images/testimonials/testimonial-5.jpg" },
];

export function Testimonials() {
  const t = useTranslations("landing");
  return (
    <section className="mx-auto max-w-[1440px] px-4 md:px-[50px] py-10 md:py-16">
      {/* Header */}
      <div className="mb-8">
        <h2 className="text-[24px] md:text-[30px] font-semibold text-foreground text-center">
          {t("testimonialsTitle")}
        </h2>
        <p className="mt-2 text-[14px] md:text-[16px] font-light text-muted-foreground text-center">
          {t("testimonialsSubtitle")}
        </p>
      </div>

      {/* Masonry-like grid — horizontal scroll on mobile */}
      <div className="flex gap-3 md:gap-4 justify-start md:justify-center overflow-x-auto pb-4 md:pb-0 md:overflow-visible snap-x snap-mandatory md:snap-none">
        {TESTIMONIALS.map((item) => {
          const name = t(`testimonial.${item.id}.name`);
          return (
          <div
            key={item.id}
            className={`group relative overflow-hidden rounded-[16px] cursor-pointer snap-center shrink-0 ${
              item.tall ? "w-[180px] md:w-[220px] h-[280px] md:h-[320px]" : "w-[180px] md:w-[220px] h-[220px] md:h-[260px] self-center"
            }`}
          >
            {/* Background image */}
            <Image src={item.image} alt={name} fill className="object-cover" />
            <div className="absolute inset-0 bg-black/10" />

            {/* Play button — centered */}
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="flex size-[48px] md:size-[56px] items-center justify-center rounded-full bg-accent shadow-lg transition-transform group-hover:scale-110">
                <Play className="size-5 fill-foreground text-foreground ms-0.5" />
              </div>
            </div>

            {/* Name + text overlay at bottom */}
            <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/50 via-black/25 to-transparent p-3 md:p-4 pt-12">
              <p className="text-[13px] md:text-[14px] font-medium text-white">{name}</p>
              <p className="mt-0.5 text-[11px] md:text-[12px] font-light text-white/75 line-clamp-2">
                {t(`testimonial.${item.id}.text`)}
              </p>
            </div>
          </div>
          );
        })}
      </div>
    </section>
  );
}
