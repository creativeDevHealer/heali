"use client";

import Link from "next/link";
import { Search, ChevronDown } from "lucide-react";
import { PractitionerCard, type PractitionerCardData } from "@/components/shared/practitioner-card";
import { useTranslations } from "next-intl";
import type { SiteCopy } from "@/lib/settings/site-copy-slots";

/**
 * The therapists shown on the home page.
 *
 * QA, 2026-09-28: this section used to be eight invented therapists with
 * placeholder bios and a hard-coded count of 2858, against seven real ones in
 * search. It now renders whatever the discovery query returns, and the count is
 * that query's total — one source of truth for both pages.
 */
export function PractitionersGrid({
  practitioners,
  total,
  copy,
}: {
  practitioners: PractitionerCardData[];
  total: number;
  copy?: SiteCopy;
}) {
  const t = useTranslations("landing");

  // Nothing approved and public yet: an empty grid under a heading reads as a
  // broken page, so the section stays out until there is something to show.
  if (practitioners.length === 0) return null;

  return (
    <section className="w-full px-4 md:px-[40px] xl:px-[60px] py-10 md:py-16">
      {/* Title + Subtitle */}
      <div className="mb-6 md:mb-[30px]">
        <h2 className="text-[24px] md:text-[30px] text-start text-black">
          <span className="font-bold">{copy?.practitionersTitle || t("practitionersTitle")}</span>
          <span className="font-light"> ({total})</span>
        </h2>
        <p className="text-[16px] md:text-[18px] font-light text-[#9f9f9f] text-start mt-2">
          {copy?.practitionersSubtitle || t("practitionersSubtitle")}
        </p>
      </div>

      {/* Toolbar — stacks on mobile. The controls are a preview of the search
          page, so each one opens it rather than filtering in place. */}
      <div className="mb-6 md:mb-10 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Right group: search input + dropdowns */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 lg:gap-[10px]">
          {/* Search input */}
          <Link
            href="/discovery"
            className="flex h-[50px] w-full sm:flex-1 lg:w-[400px] lg:flex-none items-center gap-[7px] rounded-[16px] border border-border bg-white px-[10px]"
          >
            <Search className="size-[22px] text-foreground shrink-0" />
            <span className="text-[14px] font-[family-name:var(--font-poppins)] text-[#b0b0b0] tracking-[-0.28px]">{t("searchHere")}</span>
          </Link>

          <div className="flex gap-3 lg:gap-[10px]">
            {/* Area filter */}
            <Link href="/discovery" className="flex h-[50px] flex-1 lg:w-[200px] lg:flex-none items-center justify-between rounded-[16px] border border-border bg-white px-3">
              <ChevronDown className="size-[24px] text-foreground" />
              <span className="text-[14px] font-[family-name:var(--font-poppins)] text-black tracking-[-0.28px]">{t("areaLabel")}</span>
            </Link>

            {/* Treatment type filter */}
            <Link href="/discovery" className="flex h-[50px] flex-1 lg:w-[200px] lg:flex-none items-center justify-between rounded-[16px] border border-border bg-white px-3">
              <ChevronDown className="size-[24px] text-foreground" />
              <span className="text-[14px] font-[family-name:var(--font-poppins)] text-black tracking-[-0.28px]">{t("treatmentTypeLabel")}</span>
            </Link>

            {/* What is treatment for filter */}
            <Link href="/discovery" className="flex h-[50px] flex-1 lg:w-[230px] lg:flex-none items-center justify-between rounded-[16px] border border-border bg-white px-3">
              <ChevronDown className="size-[24px] text-foreground" />
              <span className="text-[14px] font-[family-name:var(--font-poppins)] text-black tracking-[-0.28px] hidden sm:inline">{t("purposeLabel")}</span>
              <span className="text-[14px] font-[family-name:var(--font-poppins)] text-black tracking-[-0.28px] sm:hidden">{t("purposeLabelShort")}</span>
            </Link>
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
