import type { PractitionerListItem } from "@/app/(public)/discovery/actions";
import type { PractitionerCardData } from "@/components/shared/practitioner-card";

/**
 * A search result as a practitioner card — /discovery, the homepage and the
 * signed-in home all list searchPractitioners results, and each used to copy
 * the fields over by hand, so a field added to the card (the recommended
 * badge, the specialties, the price range) silently went missing on some of
 * them. Client-safe: no runtime imports.
 */
export function cardFromListItem(
  p: PractitionerListItem,
  extra: Partial<PractitionerCardData> = {}
): PractitionerCardData {
  return {
    id: p.id,
    name: p.name,
    domain: p.domainNames[0] ?? "",
    domains: p.domainNames,
    specialties: p.specialtyNames,
    price: p.price,
    priceRange: p.priceRange,
    city: p.city,
    rating: p.rating,
    reviews: p.reviews,
    availability: p.availability,
    isRecommended: p.isRecommended,
    isSpa: p.isSpa,
    hasProtectedSpace: p.hasProtectedSpace,
    bio: p.bio,
    image: p.image,
    ...extra,
  };
}
