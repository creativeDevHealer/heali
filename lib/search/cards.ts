import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAvailabilityWindows } from "@/lib/queries/availability";
import { TAXONOMY_NAME_COLUMNS, localisedNameMap } from "@/lib/taxonomy/localised";
import { fetchCardExtras } from "@/lib/search/card-extras";
import type { Locale } from "@/i18n/request";
import type { PractitionerCardData } from "@/components/shared/practitioner-card";

/**
 * Practitioner cards for a known list of ids — the favorites list and the
 * saved assistant matches.
 *
 * Same visibility rule as /discovery: only approved, publicly visible
 * profiles come back, so a favorite or a match whose therapist was unpublished
 * since quietly drops out instead of linking to a profile that 404s. The
 * result keeps the order of `ids`.
 */
export async function practitionerCardsByIds(
  ids: string[],
  locale: Locale,
  extra: Partial<PractitionerCardData> = {}
): Promise<PractitionerCardData[]> {
  if (ids.length === 0) return [];
  const admin = createAdminClient();

  const { data: rows } = await admin
    .from("practitioner_profiles")
    .select(
      "id, domain_ids, specialty_ids, price, city, average_rating, total_reviews, bio, profile_photo_url, display_name, is_recommended, is_spa, has_protected_space"
    )
    .in("id", ids)
    .eq("verification_status", "approved")
    .eq("is_publicly_visible", true);

  const profiles = (rows ?? []) as Record<string, unknown>[];
  if (profiles.length === 0) return [];

  const domainIds = [...new Set(profiles.flatMap((p) => (p.domain_ids as string[] | null) ?? []))];
  const [{ data: domains }, availability, cardExtras] = await Promise.all([
    domainIds.length > 0
      ? admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).in("id", domainIds)
      : Promise.resolve({ data: [] }),
    fetchAvailabilityWindows(
      admin,
      profiles.map((p) => p.id as string)
    ),
    // Specialties and the price range — client notes 2026-10-04 (part 3).
    fetchCardExtras(
      admin,
      profiles.map((p) => ({ id: p.id as string, specialty_ids: p.specialty_ids as string[] | null })),
      locale
    ),
  ]);
  const domainNames = localisedNameMap(domains as { id: string; name: string }[] | null, locale);

  const byId = new Map(
    profiles.map((p) => {
      const id = p.id as string;
      const names = ((p.domain_ids as string[] | null) ?? [])
        .map((d) => domainNames.get(d))
        .filter((name): name is string => Boolean(name));
      const card: PractitionerCardData = {
        id,
        name: (p.display_name as string) ?? "",
        domain: names[0] ?? "",
        domains: names,
        specialties: cardExtras.get(id)?.specialtyNames ?? [],
        price: Number(p.price) || 0,
        priceRange: cardExtras.get(id)?.priceRange ?? null,
        city: (p.city as string) ?? "",
        rating: `${Number(p.average_rating || 0).toFixed(1)}/5`,
        reviews: (p.total_reviews as number) ?? 0,
        availability: availability.get(id) ?? null,
        isRecommended: Boolean(p.is_recommended),
        isSpa: Boolean(p.is_spa),
        hasProtectedSpace: Boolean(p.has_protected_space),
        bio: (p.bio as string) ?? "",
        image: (p.profile_photo_url as string) ?? "",
        ...extra,
      };
      return [id, card] as const;
    })
  );

  return ids.map((id) => byId.get(id)).filter((c): c is PractitionerCardData => Boolean(c));
}
