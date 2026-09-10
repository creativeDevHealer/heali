"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Search, ChevronDown } from "lucide-react";
import { PractitionerCard, type PractitionerCardData } from "@/components/shared/practitioner-card";
import { useTranslations } from "next-intl";
import type { SiteCopy } from "@/lib/settings/site-copy-slots";

/**
 * Placeholder cards until the client supplies real practitioners. Only the
 * numbers and the photo live here — the name, treatment type, city and bio are
 * copy the reader sees, so they come from the message files.
 */
const PRACTITIONER_CARDS = [
  { id: "1", price: 146, rating: "4.8/5", reviews: 500, availability: "today" as const, image: "/images/practitioners/practitioner-1.jpg" },
  { id: "2", price: 180, rating: "4.9/5", reviews: 320, availability: "today" as const, image: "/images/practitioners/practitioner-2.jpg" },
  { id: "3", price: 120, rating: "4.7/5", reviews: 215, availability: "today" as const, image: "/images/practitioners/practitioner-3.jpg" },
  { id: "4", price: 160, rating: "4.6/5", reviews: 180, availability: null, image: "/images/practitioners/practitioner-4.jpg" },
  { id: "5", price: 90, rating: "4.9/5", reviews: 450, availability: "today" as const, image: "/images/practitioners/practitioner-5.jpg" },
  { id: "6", price: 200, rating: "4.8/5", reviews: 290, availability: "today" as const, image: "/images/practitioners/practitioner-6.jpg" },
  { id: "7", price: 170, rating: "4.5/5", reviews: 140, availability: "today" as const, image: "/images/practitioners/practitioner-7.jpg" },
  { id: "8", price: 250, rating: "4.7/5", reviews: 380, availability: "today" as const, image: "/images/practitioners/practitioner-8.jpg" },
];

export function PractitionersGrid({ copy }: { copy?: SiteCopy } = {}) {
  const t = useTranslations("landing");
  const practitioners: PractitionerCardData[] = useMemo(
    () =>
      PRACTITIONER_CARDS.map((card) => ({
        ...card,
        name: t(`sample.${card.id}.name`),
        domain: t(`sample.${card.id}.domain`),
        city: t(`sample.${card.id}.city`),
        bio: t(`sample.${card.id}.bio`),
      })),
    [t]
  );
  return (
    <section className="w-full px-4 md:px-[40px] xl:px-[60px] py-10 md:py-16">
      {/* Title + Subtitle */}
      <div className="mb-6 md:mb-[30px]">
        <h2 className="text-[24px] md:text-[30px] text-start text-black">
          <span className="font-bold">{copy?.practitionersTitle || t("practitionersTitle")}</span>
          <span className="font-light"> (2858)</span>
        </h2>
        <p className="text-[16px] md:text-[18px] font-light text-[#9f9f9f] text-start mt-2">
          {copy?.practitionersSubtitle || t("practitionersSubtitle")}
        </p>
      </div>

      {/* Toolbar — stacks on mobile */}
      <div className="mb-6 md:mb-10 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Right group: search input + dropdowns */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 lg:gap-[10px]">
          {/* Search input */}
          <div className="flex h-[50px] w-full sm:flex-1 lg:w-[400px] lg:flex-none items-center gap-[7px] rounded-[16px] border border-border bg-white px-[10px]">
            <Search className="size-[22px] text-foreground shrink-0" />
            <span className="text-[14px] font-[family-name:var(--font-poppins)] text-[#b0b0b0] tracking-[-0.28px]">{t("searchHere")}</span>
          </div>

          <div className="flex gap-3 lg:gap-[10px]">
            {/* Area filter */}
            <button className="flex h-[50px] flex-1 lg:w-[200px] lg:flex-none items-center justify-between rounded-[16px] border border-border bg-white px-3">
              <ChevronDown className="size-[24px] text-foreground" />
              <span className="text-[14px] font-[family-name:var(--font-poppins)] text-black tracking-[-0.28px]">{t("areaLabel")}</span>
            </button>

            {/* Treatment type filter */}
            <button className="flex h-[50px] flex-1 lg:w-[200px] lg:flex-none items-center justify-between rounded-[16px] border border-border bg-white px-3">
              <ChevronDown className="size-[24px] text-foreground" />
              <span className="text-[14px] font-[family-name:var(--font-poppins)] text-black tracking-[-0.28px]">{t("treatmentTypeLabel")}</span>
            </button>

            {/* What is treatment for filter */}
            <button className="flex h-[50px] flex-1 lg:w-[230px] lg:flex-none items-center justify-between rounded-[16px] border border-border bg-white px-3">
              <ChevronDown className="size-[24px] text-foreground" />
              <span className="text-[14px] font-[family-name:var(--font-poppins)] text-black tracking-[-0.28px] hidden sm:inline">{t("purposeLabel")}</span>
              <span className="text-[14px] font-[family-name:var(--font-poppins)] text-black tracking-[-0.28px] sm:hidden">{t("purposeLabelShort")}</span>
            </button>
          </div>
        </div>

        {/* Search CTA button */}
        <Link href="/discovery" className="flex h-[50px] w-full lg:w-[190px] items-center justify-center rounded-[10px] bg-primary cursor-pointer">
          <span className="text-[16px] text-white">{t("findMeTreatment")}</span>
        </Link>
      </div>

      {/* Grid — responsive columns */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 md:gap-10">
        {practitioners.map((p) => (
          <PractitionerCard key={p.id} practitioner={p} />
        ))}
      </div>
    </section>
  );
}
