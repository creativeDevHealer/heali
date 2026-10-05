"use client";

import { useRef } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePackageCatalogue } from "@/lib/queries/packages";
import type { PackageCard as CataloguePackage } from "@/app/(public)/packages/actions";
import type { SiteCopy } from "@/lib/settings/site-copy-slots";
import { PAGE_CONTAINER, SECTION_Y } from "@/components/shared/page-container";

/**
 * Card styling per package colour theme — the same four themes admin picks
 * from on /admin/packages. Name, blurb and price come from the catalogue.
 */
const THEMES: Record<
  string,
  { gradient: string; badgeBg: string; badgeBorder: string; iconGradient: string; iconShadow: string }
> = {
  orange: {
    gradient: "linear-gradient(to bottom, #ffd28b, #ffc15e)",
    badgeBg: "#fff6e6",
    badgeBorder: "#fed085",
    iconGradient: "radial-gradient(circle at center, #fce2b4 0%, #fecf81 100%)",
    iconShadow: "0px 4.5px 22.7px 0px #f2bd68",
  },
  green: {
    gradient: "linear-gradient(to bottom, #7de4a8, #4bb377)",
    badgeBg: "#deffec",
    badgeBorder: "#4cb578",
    iconGradient: "radial-gradient(circle at center, #8de5b2 0%, #6ccd95 50%, #4bb477 100%)",
    iconShadow: "0px 4.5px 22.7px 0px rgba(100,111,198,0.25)",
  },
  purple: {
    gradient: "linear-gradient(to bottom, #c9b6ff, #8f6be8)",
    badgeBg: "#f1ebff",
    badgeBorder: "#9d7cf0",
    iconGradient: "radial-gradient(circle at center, #d6c8ff 0%, #b39cf5 50%, #9d7cf0 100%)",
    iconShadow: "0px 4.5px 22.7px 0px #a88cf2",
  },
  teal: {
    gradient: "linear-gradient(to bottom, #7ac1b9, #3d9b90)",
    badgeBg: "#b6f0ea",
    badgeBorder: "#449f94",
    iconGradient: "radial-gradient(circle at center, #89c8c0 0%, #63b2a8 50%, #3d9b90 100%)",
    iconShadow: "0px 3.5px 17.5px 0px #43938a",
  },
};

/* Checkerboard grid pattern */
function GridPattern() {
  return (
    <>
      <div className="absolute end-[146px] top-[-1px] rotate-180 flex items-center opacity-[0.16]">
        <div className="size-[37.274px] bg-[rgba(243,246,246,0.9)]" />
        <div className="size-[37.274px] border-[0.852px] border-[rgba(243,246,246,0.9)]" />
        <div className="size-[37.274px] bg-[rgba(243,246,246,0.9)]" />
        <div className="size-[37.274px] border-[0.852px] border-[rgba(243,246,246,0.9)]" />
      </div>
      <div className="absolute end-[146px] top-[36px] flex items-center opacity-[0.16]">
        <div className="size-[37.274px] bg-[rgba(243,246,246,0.9)]" />
        <div className="size-[37.274px] border-[0.852px] border-[rgba(243,246,246,0.9)]" />
        <div className="size-[37.274px] bg-[rgba(243,246,246,0.9)]" />
        <div className="size-[37.274px] border-[0.852px] border-[rgba(243,246,246,0.9)]" />
      </div>
    </>
  );
}

function PackageIcon() {
  return (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none">
      <path
        d="M17 8C8 10 5.9 16.17 3.82 21.34L5.71 22l1-2.3A4.49 4.49 0 0 0 8 20c4 0 8.71-3.13 9-9.34.81 1.92 1.46 3.79 1.72 5.84 2.47-1.55 4.39-4.32 3.28-8.5z"
        fill="white"
        opacity="0.9"
      />
    </svg>
  );
}

function PackageCard({ pkg }: { pkg: CataloguePackage }) {
  const t = useTranslations("landing");
  const tPackages = useTranslations("packages");
  const tPkg = useTranslations("packagesPlus");
  const theme = THEMES[pkg.gradientTheme] ?? THEMES.teal;

  return (
    // The whole card opens this package's purchase, which starts with the
    // "for myself or as a gift?" choice.
    <Link
      href={`/packages?buy=${encodeURIComponent(pkg.id)}`}
      className="relative block w-[280px] lg:w-[300px] h-[329px] rounded-[16px] border border-white overflow-hidden shrink-0 shadow-[0px_3.525px_17.625px_0px_rgba(100,111,198,0.25)] transition-transform hover:-translate-y-1"
      style={{ background: theme.gradient }}
    >
      <GridPattern />

      <div
        className="absolute left-1/2 top-[calc(50%-45px)] -translate-x-1/2 -translate-y-1/2 size-[110px] rounded-full border-[3.4px] border-white flex items-center justify-center backdrop-blur-[11px]"
        style={{ background: theme.iconGradient, boxShadow: theme.iconShadow }}
      >
        <PackageIcon />
      </div>

      <div
        className="absolute start-[17px] top-[17px] flex items-center h-[28px] px-[10px] py-[2px] rounded-full"
        style={{
          backgroundColor: theme.badgeBg,
          borderWidth: "0.7px",
          borderStyle: "solid",
          borderColor: theme.badgeBorder,
        }}
      >
        <span className="text-[14px] whitespace-nowrap" style={{ color: theme.badgeBorder }}>
          {t("packageBadge")}
        </span>
      </div>

      <div className="absolute start-[24px] top-[196px] flex flex-col gap-[6px] w-[200px] text-start text-white">
        <p className="text-[20px] font-bold leading-normal line-clamp-1">{pkg.name}</p>
        <p className="text-[14px] font-light leading-[19.17px] line-clamp-2">{pkg.description}</p>
        <p className="text-[13px] font-medium tabular-nums">
          {/* Client notes 2026-09-28 — the buyer chooses the count, from this minimum. */}
          {tPkg("fromSessions", { count: pkg.minSessions })} · ₪{pkg.pricePerTreatment} {tPackages("perTreatment")}
        </p>
      </div>

      <div className="absolute end-[17px] bottom-[19px] size-[38px] rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center">
        <ArrowLeft className="size-[18px] text-white ltr:rotate-180" />
      </div>
    </Link>
  );
}

export function PackagesTeaser({ copy }: { copy?: SiteCopy } = {}) {
  const t = useTranslations("landing");
  const { data: packages = [] } = usePackageCatalogue();
  const rowRef = useRef<HTMLDivElement>(null);

  if (packages.length === 0) return null;

  // Four fit side by side on desktop; beyond that the row scrolls and the
  // arrows page through it.
  const scrolls = packages.length > 4;
  const scrollByCard = (direction: 1 | -1) => {
    const row = rowRef.current;
    if (!row) return;
    // Scrolling towards the inline end is negative scrollLeft in RTL.
    const rtl = getComputedStyle(row).direction === "rtl";
    row.scrollBy({ left: direction * (rtl ? -320 : 320), behavior: "smooth" });
  };

  return (
    <section className="bg-[#FAFAFA] w-full">
    <div className={`relative ${PAGE_CONTAINER} ${SECTION_Y}`}>
      {/* Section header */}
      <div className="flex flex-col items-center gap-3 md:gap-[18px] mb-8 md:mb-[55px]">
        <h2 className="text-[24px] md:text-[30px] font-semibold text-black text-center">
          {copy?.packagesTitle || t("packagesTitle")}
        </h2>
        <p className="text-[16px] md:text-[20px] font-light text-[#9f9f9f] text-center leading-[26px] max-w-[641px]">
          {copy?.packagesSubtitle || t("packagesSubtitle")}
        </p>
      </div>

      <div
        ref={rowRef}
        className={`flex gap-4 md:gap-10 overflow-x-auto pb-4 snap-x snap-mandatory [scrollbar-width:none] ${
          scrolls ? "md:px-[60px]" : "md:justify-center"
        }`}
      >
        {packages.map((pkg) => (
          <div key={pkg.id} className="snap-center shrink-0">
            <PackageCard pkg={pkg} />
          </div>
        ))}
      </div>

      {scrolls && (
        <>
          <button
            type="button"
            onClick={() => scrollByCard(-1)}
            aria-label={t("carouselPrev")}
            className="hidden md:flex absolute start-[40px] top-[calc(50%+40px)] size-[46px] rounded-full border border-border bg-white items-center justify-center shadow-sm hover:bg-gray-50 transition-colors"
          >
            <ChevronLeft className="size-[22px] text-foreground rtl:rotate-180" />
          </button>
          <button
            type="button"
            onClick={() => scrollByCard(1)}
            aria-label={t("carouselNext")}
            className="hidden md:flex absolute end-[40px] top-[calc(50%+40px)] size-[46px] rounded-full border border-border bg-white items-center justify-center shadow-sm hover:bg-gray-50 transition-colors"
          >
            <ChevronRight className="size-[22px] text-foreground rtl:rotate-180" />
          </button>
        </>
      )}
    </div>
    </section>
  );
}
