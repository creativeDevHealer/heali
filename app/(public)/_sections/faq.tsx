"use client";

import Image from "next/image";
import { Star } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { PAGE_CONTAINER, SECTION_Y } from "@/components/shared/page-container";

/** Ten questions, keyed into faq.items in the message files. */
const FAQ_KEYS = Array.from({ length: 10 }, (_, i) => "q" + (i + 1));

/** The anchor other pages link to (/#faq). */
export const FAQ_ANCHOR = "faq";

/**
 * @param headingLevel — h2 inside the homepage; h1 on the standalone /faq page.
 */
export function Faq({ headingLevel = "h2" }: { headingLevel?: "h1" | "h2" } = {}) {
  const t = useTranslations("faq");
  const Heading = headingLevel;

  // Client notes 2026-10-04 §8 — /#faq from another page landed at the top of
  // the homepage: the router scrolls while the page is still loading, before
  // this section exists. Scroll once it has mounted instead.
  useEffect(() => {
    const scrollIfTargeted = () => {
      if (window.location.hash !== `#${FAQ_ANCHOR}`) return;
      requestAnimationFrame(() =>
        document.getElementById(FAQ_ANCHOR)?.scrollIntoView({ block: "start" })
      );
    };
    scrollIfTargeted();
    window.addEventListener("hashchange", scrollIfTargeted);
    return () => window.removeEventListener("hashchange", scrollIfTargeted);
  }, []);

  return (
    // scroll-mt clears the sticky 80px header.
    <section id={FAQ_ANCHOR} className={`${PAGE_CONTAINER} ${SECTION_Y} scroll-mt-24`}>
      {/* Section header */}
      <div className="mb-8 md:mb-10 text-center">
        <Heading className="text-[24px] md:text-[30px] font-semibold text-foreground">{t("title")}</Heading>
        <p className="mt-3 mx-auto max-w-[700px] text-[14px] md:text-[15px] font-light text-muted-foreground leading-relaxed">
          {t("subtitle")}
        </p>
      </div>

      <div className="flex flex-col lg:flex-row gap-6 lg:gap-10">
        {/* FAQ accordion — right side (first in DOM = right in RTL) */}
        <div className="flex-1">
          <Accordion type="single" collapsible className="space-y-3">
            {FAQ_KEYS.map((key, i) => (
              <AccordionItem
                key={key}
                value={`item-${i}`}
                className="rounded-[12px] border border-border bg-white px-4 md:px-6 shadow-sm"
              >
                <AccordionTrigger className="text-start text-[15px] md:text-[16px] font-medium text-foreground hover:no-underline py-4 md:py-5">
                  {t("items." + key + ".q")}
                </AccordionTrigger>
                <AccordionContent className="text-start text-[14px] font-light text-muted-foreground leading-relaxed">
                  {t("items." + key + ".a")}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>

        {/* Testimonial quote card — stacks below on mobile */}
        <div className="w-full lg:w-[320px] lg:shrink-0">
          <div className="rounded-[20px] bg-[#f4f7f7] p-6 md:p-7 flex flex-col">
            <div className="size-[56px] rounded-full overflow-hidden mb-4 relative">
              <Image src="/images/practitioners/practitioner-1.jpg" alt={t("quoteName")} fill className="object-cover" />
            </div>

            <div className="flex gap-0.5 mb-3">
              {[1, 2, 3, 4, 5].map((s) => (
                <Star key={s} className="size-4 fill-[#f5c518] text-[#f5c518]" />
              ))}
            </div>

            <p className="text-[15px] font-light text-foreground leading-relaxed mb-4">
              &quot;{t("quoteText")}&quot;
            </p>

            <div className="mt-auto">
              <p className="text-[14px] font-medium text-foreground">{t("quoteName")}</p>
              <p className="text-[12px] font-light text-muted-foreground">{t("quoteRole")}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
