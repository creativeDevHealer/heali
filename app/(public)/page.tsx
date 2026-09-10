import { getLocale } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import { fetchSiteCopy } from "@/lib/settings/site-copy";
import { Hero } from "./_sections/hero";
import { DomainsCarousel } from "./_sections/domains-carousel";
import { HowItWorks } from "./_sections/how-it-works";
import { PractitionersGrid } from "./_sections/practitioners-grid";
import { PackagesTeaser } from "./_sections/packages-teaser";
import { Testimonials } from "./_sections/testimonials";
import { ArticlesTeaser } from "./_sections/articles-teaser";
import { Faq } from "./_sections/faq";
import { Newsletter } from "./_sections/newsletter";

export default async function HomePage() {
  // Admin requirements 2026-09 — texts edited in /admin/site-content; any not
  // overridden come from the message files as before.
  const copy = await fetchSiteCopy((await getLocale()) as Locale);

  return (
    <>
      {/* Section 6.2 — Hero */}
      <Hero copy={copy} />

      {/* Section 6.3 — Treatment Domains Carousel */}
      <DomainsCarousel copy={copy} />

      {/* Section 6.4 — How It Works */}
      <HowItWorks />

      {/* Section 6.5 — Featured Practitioners */}
      <PractitionersGrid copy={copy} />

      {/* Section 6.6 — Treatment Packages Teaser */}
      <PackagesTeaser copy={copy} />

      {/* Section 6.7 — Help Banner */}

      {/* Section 6.8 — Testimonials */}
      <Testimonials />

      {/* Section 6.9 — Articles Teaser */}
      <ArticlesTeaser />

      {/* Section 6.10 — FAQ */}
      <Faq />

      {/* Section 6.11 — Newsletter */}
      <Newsletter />
    </>
  );
}
