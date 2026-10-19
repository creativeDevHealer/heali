/**
 * Photography on the business landing page (client notes 2026-10-19: "quality
 * photography", Oura-level aesthetics).
 *
 * These are the site's existing licensed photos (see
 * public/images/domains/CREDITS.md) standing in until the client supplies
 * Heali for Business photography. Swapping a file here is the only change
 * needed — every section reads its image from this map.
 */
export const BUSINESS_IMAGES = {
  hero: "/images/hero-bg.jpg",
  /** Plan cards, keyed by landing-card key; anything else uses `fallback`. */
  plans: {
    retainer: "/images/domains/reiki.jpg",
    "one-time": "/images/domains/aromatherapy.jpg",
    fallback: "/images/domains/reflexology.jpg",
  } as Record<string, string>,
  /** "One platform" tiles — the key is the label's message key. */
  tiles: [
    { key: "psychotherapy", src: "/images/domains/psychotherapy.jpg" },
    { key: "reflexology", src: "/images/domains/reflexology.jpg" },
    { key: "meditation", src: "/images/domains/meditation.jpg" },
    { key: "shiatsu", src: "/images/domains/shiatsu.jpg" },
    { key: "acupuncture", src: "/images/domains/acupuncture.jpg" },
    { key: "yoga", src: "/images/domains/therapeutic-yoga.jpg" },
  ],
} as const;
