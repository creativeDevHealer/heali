/**
 * Photography on the business landing page — client notes 2026-10-19 ("quality
 * photography", Oura-level aesthetics) and 2026-10-20 ("high-quality
 * lifestyle photos: premium, human and precise; no generic stock, no people
 * smiling at the camera in an office, nothing artificial or cluttered").
 *
 * The hero, the plan cards and the psychotherapy tile are lifestyle photos
 * chosen to that brief (public/images/business/CREDITS.md); the other tiles
 * are the treatment photos the rest of the site uses
 * (public/images/domains/CREDITS.md). Swapping a file here is the only change
 * needed — every section reads its image from this map.
 */
export const BUSINESS_IMAGES = {
  hero: "/images/business/hero-sunrise-meditation.jpg",
  /** Plan cards, keyed by landing-card key; anything else uses `fallback`. */
  plans: {
    retainer: "/images/business/plan-monthly-yoga-studio.jpg",
    "one-time": "/images/business/plan-gifts-hot-stone-spa.jpg",
    fallback: "/images/domains/reflexology.jpg",
  } as Record<string, string>,
  /** "One platform" tiles — the key is the label's message key. */
  tiles: [
    { key: "psychotherapy", src: "/images/business/tile-psychotherapy.jpg" },
    { key: "reflexology", src: "/images/domains/reflexology.jpg" },
    { key: "meditation", src: "/images/domains/meditation.jpg" },
    { key: "shiatsu", src: "/images/domains/shiatsu.jpg" },
    { key: "acupuncture", src: "/images/domains/acupuncture.jpg" },
    { key: "yoga", src: "/images/domains/therapeutic-yoga.jpg" },
  ],
} as const;
