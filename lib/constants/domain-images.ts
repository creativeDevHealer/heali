/**
 * Category photos for the homepage treatment-type cards.
 *
 * Keyed by a slug of the type's English name (see `fetchDomainHighlights`),
 * because the Hebrew name is data an admin can rename and the id differs per
 * environment. A type with no photo here falls back to a neutral image, so a
 * newly added type renders immediately and simply gains its photo later.
 *
 * Files live in public/images/domains/<slug>.jpg; sources are listed in
 * public/images/domains/CREDITS.md.
 */
const DOMAIN_IMAGE_SLUGS = new Set<string>([
  "acupuncture",
  "medical-massage",
  "reflexology",
  "meditation",
  "psychotherapy",
  "aromatherapy",
  "naturopathy",
  "homeopathy",
  "therapeutic-yoga",
  "reiki",
  "occupational-therapy",
  "shiatsu",
]);

const FALLBACK_IMAGES = [
  "/images/domains/domain-1.jpg",
  "/images/domains/domain-2.jpg",
  "/images/domains/domain-3.jpg",
  "/images/domains/domain-4.jpg",
];

export function domainImageFor(slug: string, index: number): { src: string; isPhoto: boolean } {
  if (DOMAIN_IMAGE_SLUGS.has(slug)) return { src: `/images/domains/${slug}.jpg`, isPhoto: true };
  return { src: FALLBACK_IMAGES[index % FALLBACK_IMAGES.length], isPhoto: false };
}
