"use server";

import { createClient } from "@/lib/supabase/server";
import { fetchAvailabilityWindows } from "@/lib/queries/availability";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  localisedNameMap,
} from "@/lib/taxonomy/localised";
import { sessionMinutes } from "@/lib/availability/duration";
import { trackStateOf } from "@/lib/tracks";
import { clinicLocation } from "@/lib/utils/calendar-link";
import { fetchCardExtras } from "@/lib/search/card-extras";

export interface PractitionerProfile {
  id: string;
  userId: string;
  name: string;
  domainNames: string[];
  specialtyNames: string[];
  price: number;
  pricingModel: string;
  city: string;
  /** PRD §9.4 — the clinic address for Waze ("street, city"), or the city. */
  navigationAddress: string;
  area: string;
  rating: string;
  reviews: number;
  bio: string;
  image: string;
  languages: string[];
  domainIds: string[];
  isHighlyRated: boolean;
  /** #28 — admin-granted badge, distinct from the rating-derived one. */
  isRecommended: boolean;
  /** #15 — participates in Heali's package model. */
  packageModelEnabled: boolean;
  /** Admin requirements 2026-09 — the clinic has a protected space (מרחב מוגן). */
  hasProtectedSpace: boolean;
  /** Terms §11.1 — a spa venue, whose own terms the patient accepts when booking. */
  isSpa: boolean;
  /** The venue's terms in the reader's language (Hebrew when there's no English). */
  spaTerms: string;
}

export interface PractitionerReview {
  id: string;
  reviewerName: string;
  rating: number;
  comment: string;
  createdAt: string;
  isAnonymous: boolean;
}

export async function fetchPractitionerById(id: string): Promise<PractitionerProfile | null> {
  const supabase = await createClient();
  const locale = (await getLocale()) as Locale;

  // `*` rather than a column list: has_protected_space arrives with a
  // migration, and naming a column that doesn't exist yet would fail the whole
  // query and take the profile page down with it. Only the fields mapped below
  // ever leave this server action.
  const { data, error } = await supabase
    .from("practitioner_profiles")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return null;

  // Fetch domain names
  const domainIds = (data.domain_ids as string[]) || [];
  const specialtyIds = (data.specialty_ids as string[]) || [];
  let domainNames: string[] = [];
  let specialtyNames: string[] = [];

  if (domainIds.length > 0) {
    const { data: domains } = await supabase
      .from("treatment_domains")
      .select(TAXONOMY_NAME_COLUMNS)
      .in("id", domainIds);
    domainNames = (domains ?? []).map((d) => localisedName(d, locale));
  }

  if (specialtyIds.length > 0) {
    const { data: specialties } = await supabase
      .from("specialties")
      .select(TAXONOMY_NAME_COLUMNS)
      .in("id", specialtyIds);
    specialtyNames = (specialties ?? []).map((s) => localisedName(s, locale));
  }

  const avgRating = Number(data.average_rating || 0);

  return {
    id: data.id,
    userId: data.user_id,
    name: (data.display_name as string) ?? "",
    domainNames,
    specialtyNames,
    price: Number(data.price),
    pricingModel: data.pricing_model,
    city: data.city ?? "",
    navigationAddress: clinicLocation(data),
    area: data.area ?? "",
    rating: `${avgRating.toFixed(1)}/5`,
    reviews: data.total_reviews ?? 0,
    bio: data.bio ?? "",
    image: data.profile_photo_url ?? "",
    languages: (data.languages as string[]) ?? [],
    domainIds: (data.domain_ids as string[]) ?? [],
    isHighlyRated: avgRating >= 4.5,
    isRecommended: Boolean(data.is_recommended),
    // Agreement §3 — only a therapist Heali approved for the packages track takes packages.
    packageModelEnabled: trackStateOf(data).onPackageTrack,
    hasProtectedSpace: Boolean(data.has_protected_space),
    isSpa: Boolean(data.is_spa),
    spaTerms:
      (locale === "en" && ((data.spa_terms_en as string | null) ?? "").trim()) ||
      ((data.spa_terms as string | null) ?? "").trim(),
  };
}

export interface PractitionerReviewsPage {
  reviews: PractitionerReview[];
  /** Every approved review of this therapist — what "view all" leads to. */
  total: number;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The most one call returns; "view all" pages through in steps of this. */
const REVIEWS_MAX_PAGE = 50;

/**
 * Approved reviews of one therapist, newest first, plus how many there are.
 *
 * Client notes 2026-10-04 §3 — "view all reviews" was a button with no
 * handler, and it showed whenever the profile's rating count was above four
 * even when not one review could be listed. The profile now shows the first
 * few and loads the rest through this, so it pages; the count is of reviews
 * that can actually be shown. One query, joined through the booking, instead
 * of reading every booking id first.
 */
export async function fetchPractitionerReviews(
  practitionerId: string,
  options: { offset?: number; limit?: number } = {}
): Promise<PractitionerReviewsPage> {
  if (!UUID_PATTERN.test(practitionerId)) return { reviews: [], total: 0 };
  const t = await getTranslations("profile");
  const supabase = await createClient();
  const admin = createAdminClient();
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 10), 1), REVIEWS_MAX_PAGE);
  const offset = Math.max(Math.floor(options.offset ?? 0), 0);

  // Only for a profile the visitor may see — RLS decides, as on the page.
  const { data: visible } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("id", practitionerId)
    .maybeSingle();
  if (!visible) return { reviews: [], total: 0 };

  // Service role for the join: bookings aren't readable to visitors. Only the
  // public review fields mapped below leave this action.
  const { data: reviews, count, error } = await admin
    .from("reviews")
    .select("id, rating, comment, reviewer_first_name, is_anonymous, created_at, bookings!inner(practitioner_id)", {
      count: "exact",
    })
    .eq("bookings.practitioner_id", practitionerId)
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) {
    // PGRST103: asked past the end (a review was removed meanwhile).
    if (error.code !== "PGRST103") console.error("[fetchPractitionerReviews]", error.message);
    return { reviews: [], total: count ?? 0 };
  }

  return {
    total: count ?? 0,
    reviews: (reviews ?? []).map((r: Record<string, unknown>) => ({
      id: r.id as string,
      reviewerName: (r.is_anonymous
        ? t("reviewerAnonymous")
        : r.reviewer_first_name ?? t("reviewerDefault")) as string,
      rating: r.rating as number,
      comment: (r.comment as string) ?? "",
      createdAt: r.created_at as string,
      isAnonymous: r.is_anonymous as boolean,
    })),
  };
}

export async function fetchSimilarPractitioners(practitionerId: string, domainIds: string[]) {
  const supabase = await createClient();
  const locale = (await getLocale()) as Locale;

  if (domainIds.length === 0) return [];

  const { data } = await supabase
    .from("practitioner_profiles")
    .select(`
      id,
      user_id,
      domain_ids,
      price,
      city,
      average_rating,
      total_reviews,
      bio,
      profile_photo_url,
      display_name,
      is_spa,
      is_recommended,
      has_protected_space,
      specialty_ids
    `)
    .eq("verification_status", "approved")
    .eq("is_publicly_visible", true)
    .neq("id", practitionerId)
    .overlaps("domain_ids", domainIds)
    .limit(3);

  // Fetch domain names
  const allDomainIds = [...new Set((data ?? []).flatMap((p: Record<string, unknown>) => (p.domain_ids as string[]) || []))];
  let domainMap = new Map<string, string>();

  if (allDomainIds.length > 0) {
    const { data: domains } = await supabase
      .from("treatment_domains")
      .select(TAXONOMY_NAME_COLUMNS)
      .in("id", allDomainIds);
    domainMap = localisedNameMap(domains, locale);
  }

  // #19 — real badge data instead of the hardcoded `available: true` these
  // cards used to carry. The card extras (specialties, price range — client
  // notes 2026-10-04 part 3) in the same round.
  const [availabilityMap, extras] = await Promise.all([
    fetchAvailabilityWindows(
      supabase,
      (data ?? []).map((p: Record<string, unknown>) => p.id as string)
    ),
    fetchCardExtras(
      supabase,
      (data ?? []).map((p: Record<string, unknown>) => ({
        id: p.id as string,
        specialty_ids: p.specialty_ids as string[] | null,
      })),
      locale
    ),
  ]);

  return (data ?? []).map((p: Record<string, unknown>) => {
    const pDomainIds = (p.domain_ids as string[]) || [];
    const names = pDomainIds.map((id: string) => domainMap.get(id) ?? "").filter(Boolean);
    const extra = extras.get(p.id as string);
    return {
      id: p.id as string,
      name: (p.display_name as string) ?? "",
      domain: names[0] ?? "",
      domains: names,
      specialties: extra?.specialtyNames ?? [],
      price: Number(p.price),
      priceRange: extra?.priceRange ?? null,
      city: (p.city as string) ?? "",
      rating: `${Number(p.average_rating || 0).toFixed(1)}/5`,
      reviews: (p.total_reviews as number) ?? 0,
      availability: availabilityMap.get(p.id as string) ?? null,
      bio: (p.bio as string) ?? "",
      image: (p.profile_photo_url as string) ?? "",
      isSpa: Boolean(p.is_spa),
      // The recommended badge was missing from these cards only.
      isRecommended: Boolean(p.is_recommended),
      hasProtectedSpace: Boolean(p.has_protected_space),
    };
  });
}

export async function fetchPractitionerCertificates(practitionerId: string) {
  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("user_id")
    .eq("id", practitionerId)
    .single();

  if (!profile) return [];

  const { data: files } = await supabase.storage.from("certificates").list(profile.user_id);
  if (!files || files.length === 0) return [];

  return files.map((f) => {
    const { data: urlData } = supabase.storage.from("certificates").getPublicUrl(`${profile.user_id}/${f.name}`);
    return { name: f.name, url: urlData.publicUrl };
  });
}

export async function fetchPractitionerArticles(practitionerId: string) {
  const locale = (await getLocale()) as Locale;
  const dateLocale = locale === "he" ? "he-IL" : "en-GB";
  const supabase = await createClient();
  const { data } = await supabase
    .from("articles")
    .select("id, title, slug, background_image_url, created_at, category_id")
    .eq("practitioner_id", practitionerId)
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(3);

  if (!data || data.length === 0) return [];

  const catIds = [...new Set(data.map((a) => a.category_id).filter(Boolean))];
  let catMap = new Map<string, string>();
  if (catIds.length > 0) {
    const { data: cats } = await supabase
      .from("categories")
      .select(TAXONOMY_NAME_COLUMNS)
      .in("id", catIds as string[]);
    catMap = localisedNameMap(cats, locale);
  }

  return data.map((a) => ({
    id: a.id,
    title: a.title,
    slug: a.slug,
    image: a.background_image_url ?? "",
    category: catMap.get(a.category_id ?? "") ?? "",
    date: new Date(a.created_at).toLocaleDateString(dateLocale),
  }));
}

export interface PractitionerOffering {
  id: string;
  treatmentType: string;
  specialties: string[];
  price: number;
  /** Null for a custom type not yet promoted into the taxonomy. */
  domainId: string | null;
  /** Terms §4 — session length, shown before booking (55 unless Heali approved another). */
  durationMinutes: number;
}

/**
 * The practitioner's approved priced offerings — patient note #29 asks for
 * every price to be visible, not just the entry one, and therapist notes
 * #12–#23 are what make several possible.
 *
 * Only approved blocks are returned: a newly-added treatment type stays off the
 * public profile until admin clears it (#23).
 */
export async function fetchPractitionerOfferings(
  practitionerId: string
): Promise<PractitionerOffering[]> {
  const supabase = await createClient();
  const locale = (await getLocale()) as Locale;

  // `*` for the same reason as fetchPractitionerById: duration_minutes arrives
  // with a migration, and naming it before it exists would empty every
  // profile's price list. Only the fields mapped below leave this action.
  const { data } = await supabase
    .from("practitioner_treatment_types")
    .select("*")
    .eq("practitioner_id", practitionerId)
    .eq("status", "approved")
    .order("price", { ascending: true });

  if (!data || data.length === 0) return [];

  const domainIds = [...new Set(data.map((r) => r.domain_id).filter(Boolean))] as string[];
  const specialtyIds = [...new Set(data.flatMap((r) => (r.specialty_ids as string[]) ?? []))];

  const [domainsRes, specialtiesRes] = await Promise.all([
    domainIds.length
      ? supabase.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).in("id", domainIds)
      : Promise.resolve({ data: [] }),
    specialtyIds.length
      ? supabase.from("specialties").select(TAXONOMY_NAME_COLUMNS).in("id", specialtyIds)
      : Promise.resolve({ data: [] }),
  ]);

  const domainNames = localisedNameMap(
    domainsRes.data as { id: string; name: string; name_en?: string | null }[],
    locale
  );
  const specialtyNames = localisedNameMap(
    specialtiesRes.data as { id: string; name: string; name_en?: string | null }[],
    locale
  );

  return data.map((r) => ({
    id: r.id as string,
    // A custom type the therapist typed shows its own name until it's promoted
    // into the taxonomy.
    treatmentType:
      domainNames.get(r.domain_id as string) ?? (r.custom_domain_name as string) ?? "",
    specialties: ((r.specialty_ids as string[]) ?? [])
      .map((id) => specialtyNames.get(id))
      .filter(Boolean) as string[],
    price: Number(r.price) || 0,
    domainId: (r.domain_id as string) ?? null,
    durationMinutes: sessionMinutes(r.duration_minutes),
  }));
}

/**
 * The fixed per-session price under the package model — therapist note #42.
 * Read-only to therapists; admin edits it in platform_settings.
 */
export async function fetchPackageSessionPrice(): Promise<number> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("platform_settings")
    .select("value")
    .eq("key", "package_session_payout")
    .single();
  return Number(data?.value ?? 150);
}
