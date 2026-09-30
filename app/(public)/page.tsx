import { getLocale } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import { fetchSiteCopy } from "@/lib/settings/site-copy";
import { searchPractitioners } from "./discovery/actions";
import { Hero } from "./_sections/hero";
import { DomainsCarousel } from "./_sections/domains-carousel";
import { HowItWorks } from "./_sections/how-it-works";
import { PractitionersGrid } from "./_sections/practitioners-grid";
import { PackagesTeaser } from "./_sections/packages-teaser";
import { ArticlesTeaser } from "./_sections/articles-teaser";
import { Faq } from "./_sections/faq";
import { Newsletter } from "./_sections/newsletter";
import { Testimonials } from "./_sections/testimonials";
import { fetchPublishedTestimonials } from "./_sections/testimonials-data";
import { fetchGoogleReviews } from "@/lib/maps/google-reviews";

export default async function HomePage() {
  // Admin requirements 2026-09 — texts edited in /admin/site-content; any not
  // overridden come from the message files as before.
  const copy = await fetchSiteCopy((await getLocale()) as Locale);
  // The same source as /discovery, so the count on both pages agrees.
  const featured = await searchPractitioners({ limit: 8 });
  // Section 6.8 — real Google reviews (QA 2026-09-28 §5) and approved patient
  // testimonials (client notes 2026-09-28 §3). Either may be empty.
  const [googleReviews, testimonials] = await Promise.all([
    fetchGoogleReviews((await getLocale()) as Locale),
    fetchPublishedTestimonials(),
  ]);

  return (
    <>
      {/* Section 6.2 — Hero */}
      <Hero copy={copy} />

      {/* Section 6.3 — Treatment Domains Carousel */}
      <DomainsCarousel copy={copy} />

      {/* Section 6.4 — How It Works */}
      <HowItWorks />

      {/* Section 6.5 — Featured Practitioners */}
      <PractitionersGrid
        copy={copy}
        total={featured.total}
        practitioners={featured.practitioners.map((p) => ({
          id: p.id,
          name: p.name,
          domain: p.domainNames[0] ?? "",
          price: p.price,
          city: p.city,
          rating: p.rating,
          reviews: p.reviews,
          availability: p.availability,
          isRecommended: p.isRecommended,
          isSpa: p.isSpa,
          bio: p.bio,
          image: p.image,
        }))}
      />

      {/* Section 6.6 — Treatment Packages Teaser */}
      <PackagesTeaser copy={copy} />

      {/* Section 6.7 — Help Banner */}

      {/* Section 6.8 — Testimonials. The placeholder videos stay out (client
          notes, 2026-09-17); this shows only real reviews and approved
          testimonials, and renders nothing while there are none. */}
      <Testimonials google={googleReviews} testimonials={testimonials} />

      {/* Section 6.9 — Articles Teaser */}
      <ArticlesTeaser />

      {/* Section 6.10 — FAQ */}
      <Faq />

      {/* Section 6.11 — Newsletter */}
      <Newsletter />
    </>
  );
}
