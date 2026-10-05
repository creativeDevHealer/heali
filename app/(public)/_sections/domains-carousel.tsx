"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useDomainHighlights } from "@/lib/queries/practitioners";
import { domainImageFor } from "@/lib/constants/domain-images";
import type { SiteCopy } from "@/lib/settings/site-copy-slots";
import { PAGE_CONTAINER, SECTION_Y } from "@/components/shared/page-container";

const PER_PAGE = 4;

/**
 * "Our treatments" — one card per real treatment type.
 *
 * The whole card is the link, and it filters discovery by the type's id. It
 * used to be a hardcoded list of names that didn't exist in the database, with
 * only a small pill clickable, so every card led to the same unfiltered list.
 */
export function DomainsCarousel({ copy }: { copy?: SiteCopy } = {}) {
  const t = useTranslations("landing");
  const [page, setPage] = useState(0);
  const { data: domains = [], isLoading } = useDomainHighlights();

  const totalPages = Math.max(1, Math.ceil(domains.length / PER_PAGE));
  const currentPage = Math.min(page, totalPages - 1);
  const visible = domains.slice(currentPage * PER_PAGE, (currentPage + 1) * PER_PAGE);

  if (!isLoading && domains.length === 0) return null;

  return (
    <section className={`${PAGE_CONTAINER} ${SECTION_Y}`}>

      {/* Header */}
      <div className="mb-8 md:mb-[46px] flex flex-col items-center gap-5">
        <div className="flex flex-col items-center gap-3 md:gap-[18px]">
          <h2 className="text-[24px] md:text-[30px] font-semibold text-black text-center">
            {copy?.domainsTitle || t("domainsTitle")}
          </h2>
          <p className="text-[16px] md:text-[20px] font-light text-[#9f9f9f] text-center">
            {copy?.domainsSubtitle || t("domainsSubtitle")}
          </p>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center gap-5">
            <button
              onClick={() => setPage(Math.max(0, currentPage - 1))}
              disabled={currentPage === 0}
              aria-label={t("carouselPrev")}
              className="flex size-[46px] items-center justify-center rounded-full border border-[#cddbdb] bg-white transition-colors hover:bg-[#f3f6f6] disabled:opacity-40"
            >
              <ChevronLeft className="size-5 rtl:rotate-180" />
            </button>
            <button
              onClick={() => setPage(Math.min(totalPages - 1, currentPage + 1))}
              disabled={currentPage === totalPages - 1}
              aria-label={t("carouselNext")}
              className="flex size-[46px] items-center justify-center rounded-full border border-[#cddbdb] bg-white transition-colors hover:bg-[#f3f6f6] disabled:opacity-40"
            >
              <ChevronRight className="size-5 rtl:rotate-180" />
            </button>
          </div>
        )}
      </div>

      {/* Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-[23px]">
        {isLoading
          ? Array.from({ length: PER_PAGE }, (_, i) => (
              <div key={i} className="h-[205px] animate-pulse rounded-[16px] border border-[#cddbdb] bg-white" />
            ))
          : visible.map((domain, i) => {
              const image = domainImageFor(domain.imageSlug, currentPage * PER_PAGE + i);
              return (
                <Link
                  key={domain.id}
                  href={`/discovery?domainId=${encodeURIComponent(domain.id)}`}
                  className="group relative flex h-[205px] flex-col overflow-hidden rounded-[16px] border border-[#cddbdb] bg-white p-[8px] transition-all duration-300 hover:border-transparent hover:bg-gradient-to-br hover:from-[#21544e] hover:to-[#3a8a7a] hover:shadow-lg"
                >
                  {/* Photo with the name over a bottom scrim */}
                  <div className="relative h-[141px] w-full overflow-hidden rounded-[10px] bg-[#f3f6f6]">
                    <Image
                      src={image.src}
                      alt={domain.name}
                      fill
                      sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw"
                      className={`object-cover transition-transform duration-500 group-hover:scale-105 ${
                        image.isPhoto ? "" : "opacity-40"
                      }`}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent" />
                    <div className="absolute inset-x-[13px] bottom-[10px] flex flex-col gap-[2px] text-start">
                      <p className="truncate text-[20px] font-medium leading-normal text-white">
                        {domain.name}
                      </p>
                      <p className="text-[14px] font-light leading-[19px] text-white/85">
                        {t("practitionersInDomain", { count: domain.practitionerCount })}
                      </p>
                    </div>
                  </div>

                  {/* Pill — bottom, on the reading-end side */}
                  <div className="mt-auto flex w-full justify-end pt-[8px]">
                    <span className="flex h-[35px] w-fit items-center justify-end gap-[6.39px] rounded-full border border-[#cddbdb] px-[10.65px] text-[16px] font-light text-black transition-colors group-hover:border-white group-hover:bg-white">
                      <span className="whitespace-nowrap">{t("viewAllPractitioners")}</span>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/images/domain-arrow.svg" alt="" width={19} height={19} className="ltr:rotate-180" />
                    </span>
                  </div>
                </Link>
              );
            })}
      </div>
    </section>
  );
}
