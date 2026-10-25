"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAvailabilityWindows } from "@/lib/queries/availability";
import type { AvailabilityWindow } from "@/lib/queries/availability-window";
import { getLocale } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  localisedNameMap,
  localisedPackage,
} from "@/lib/taxonomy/localised";
import { geocodeCity, isGeocodingEnabled, type GeoPoint } from "@/lib/maps/geocoding";
import {
  practitionerIdsInBounds,
  practitionerIdsNearPoint,
  practitionerPoints,
  type ClinicPoint,
  type PractitionerGeoRow,
} from "@/lib/maps/clinic-locations";
import { isRadiusKm, NEAR_ME_DEFAULT_RADIUS_KM } from "@/lib/maps/radius";
import { normaliseBounds, type MapBounds } from "@/lib/maps/bounds";
import { cityCentre } from "@/lib/constants/city-coordinates";
import { redeemablePackageFor } from "@/lib/packages/redeem";
import { fetchCardExtras } from "@/lib/search/card-extras";
import {
  citiesMatching,
  fetchAreas,
  practitionerIdsInArea,
  practitionerIdsInCities,
  type AreaOption,
} from "@/lib/search/areas";

export interface PractitionerSearchParams {
  search?: string;
  domainId?: string;
  specialtyId?: string;
  /**
   * #18.1 — narrows the list to therapists a given package can actually be
   * redeemed with. Not the same as `domainId`: a package can unlock several
   * treatment types at once, and only package-model therapists qualify.
   */
  packageId?: string;
  /**
   * Client notes 2026-10-04 — "מימוש טיפול" from a package the patient holds
   * (a patient_packages id): the therapists that package can be booked with,
   * read from the package's own snapshot rather than the catalogue row. See
   * lib/packages/redeem.ts.
   */
  walletPackageId?: string;
  /**
   * PRD §6.2 — an `areas` row id: therapists with a clinic in any of the
   * area's cities (from the seeded `cities` table).
   */
  areaId?: string;
  /** Any of the therapist's clinic cities, not only the first. */
  city?: string;
  /**
   * QA 2026-09-28 §4 — with a city, widens the search to clinics within this
   * many km of the city's centre (5 / 10 / 20 / 50). Ignored without the Maps
   * key, where the city filter stays an exact match.
   */
  radiusKm?: number;
  /**
   * "Near my location" — client notes 2026-10-04 §6: the position the
   * patient's browser reported. With `radiusKm`, therapists with a clinic
   * within that distance of it; takes the place of the city filter.
   */
  nearLat?: number;
  nearLng?: number;
  /**
   * Client notes 2026-10-25 — "the filtering should be by the map": the map's
   * "search this area" rectangle. Therapists with a clinic inside it; ANDed
   * with every other filter, so paging and the count stay right.
   */
  bounds?: MapBounds;
  /** "male" | "female" — practitioner_profiles.gender (2026-10-discovery.sql). */
  gender?: string;
  language?: string;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  sortBy?: "rating" | "price_asc" | "price_desc" | "newest";
  page?: number;
  limit?: number;
}


export interface PractitionerListItem {
  id: string;
  userId: string;
  name: string;
  domainNames: string[];
  price: number;
  pricingModel: string;
  city: string;
  rating: string;
  reviews: number;
  availability: AvailabilityWindow | null;
  /** #21 — admin-granted badge shown on the card. */
  isRecommended: boolean;
  /** Terms §11.1 — a spa venue; the card shows the spa badge. */
  isSpa: boolean;
  /** Admin requirements 2026-09 — the clinic has a protected space (מרחב מוגן). */
  hasProtectedSpace: boolean;
  /** Client notes 2026-10-04 (part 3) — the card's specialty chips; see lib/search/card-extras.ts. */
  specialtyNames: string[];
  /** Lowest–highest approved treatment-type price; null falls back to `price`. */
  priceRange: { min: number; max: number } | null;
  bio: string;
  image: string;
  languages: string[];
}

export interface PractitionerSearchResult {
  practitioners: PractitionerListItem[];
  total: number;
  page: number;
  totalPages: number;
}

type IdRows = { data: { id: string }[] | null };

/**
 * PostgREST `or` clauses that make a free-text term match a practitioner: a
 * treatment type or specialty named like it (either language), or a therapist
 * whose name or any clinic city contains it.
 *
 * The term itself only ever goes into parameterised `ilike` lookups. What ends
 * up in the raw `or` expression is ids read back from the database, so nothing
 * a visitor types — commas, quotes, parentheses — can change the filter.
 */
async function searchClauses(term: string, areas: AreaOption[]): Promise<string[]> {
  const admin = createAdminClient();
  const pattern = `%${term}%`;
  const taxonomyByName = (table: "treatment_domains" | "specialties") =>
    Promise.all(
      (["name", "name_en"] as const).map((column) =>
        admin.from(table).select("id").eq("is_active", true).ilike(column, pattern)
      )
    );

  const [domainRes, specialtyRes, nameRes, cityRes, bioRes, clinicCityIds] = await Promise.all([
    taxonomyByName("treatment_domains"),
    taxonomyByName("specialties"),
    admin.from("practitioner_profiles").select("id").ilike("display_name", pattern).limit(200),
    admin.from("practitioner_profiles").select("id").ilike("city", pattern).limit(200),
    // Client notes 2026-10-04 §1 — what people type is often what they need
    // help with ("כאבי גב") rather than a treatment's name, and that is in
    // the therapist's own description.
    admin.from("practitioner_profiles").select("id").ilike("bio", pattern).limit(200),
    // #7 — `city` above is only a therapist's first city. An array column
    // can't be `ilike`d, so the term is turned into the listed city names it
    // could mean and those are matched against every clinic city.
    practitionerIdsInCities(citiesMatching(term, areas)),
  ]);

  const idsOf = (results: IdRows[]) => [
    ...new Set(results.flatMap((r) => (r.data ?? []).map((row) => row.id))),
  ];
  const domainIds = idsOf(domainRes as IdRows[]);
  const specialtyIds = idsOf(specialtyRes as IdRows[]);
  const practitionerIds = [
    ...new Set([...idsOf([nameRes, cityRes, bioRes] as IdRows[]), ...clinicCityIds]),
  ];

  const clauses: string[] = [];
  if (domainIds.length > 0) clauses.push(`domain_ids.ov.{${domainIds.join(",")}}`);
  if (specialtyIds.length > 0) clauses.push(`specialty_ids.ov.{${specialtyIds.join(",")}}`);
  if (practitionerIds.length > 0) clauses.push(`id.in.(${practitionerIds.join(",")})`);
  return clauses;
}

/**
 * practitioner_profiles.gender arrives with db/migrations/2026-10-discovery.sql,
 * which runs after this code is deployed. Filtering on a column that doesn't
 * exist fails the whole search, so the gender filter asks first — a zero-row
 * read, and only when that filter is used. Asked through the same client the
 * search uses, so a column that client can't read is skipped too, rather than
 * emptying the results.
 */
/** The "near my location" point, when both coordinates are real ones. */
function nearPointOf(params: PractitionerSearchParams): GeoPoint | null {
  const { nearLat: lat, nearLng: lng } = params;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return { lat, lng };
}

async function hasGenderColumn(supabase: Awaited<ReturnType<typeof createClient>>): Promise<boolean> {
  const { error } = await supabase.from("practitioner_profiles").select("gender").limit(0);
  return !error;
}

export interface DomainHighlight {
  id: string;
  /** In the viewer's language. */
  name: string;
  /** Stable, language-neutral key for the category's image file. */
  imageSlug: string;
  practitionerCount: number;
}

/**
 * The homepage "our treatments" carousel — one card per real treatment type.
 *
 * It used to be a hardcoded list whose names didn't match the database, so
 * every card led to the same unfiltered list. Cards now carry the domain id,
 * and the count is how many published therapists actually offer it.
 */
export async function fetchDomainHighlights(): Promise<DomainHighlight[]> {
  const supabase = await createClient();
  const locale = (await getLocale()) as Locale;

  const [{ data: domains }, { data: profiles }] = await Promise.all([
    supabase.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).eq("is_active", true),
    supabase
      .from("practitioner_profiles")
      .select("domain_ids")
      .eq("verification_status", "approved")
      .eq("is_publicly_visible", true),
  ]);

  const counts = new Map<string, number>();
  for (const p of profiles ?? []) {
    for (const id of (p.domain_ids as string[] | null) ?? []) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }

  const rows: DomainHighlight[] = (domains ?? [])
    .map((d: { id: string; name: string; name_en?: string | null }) => ({
      id: d.id,
      name: localisedName(d, locale),
      imageSlug: (d.name_en ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      practitionerCount: counts.get(d.id) ?? 0,
    }))
    .sort((a, b) => b.practitionerCount - a.practitionerCount || a.name.localeCompare(b.name));

  // A card that opens an empty list reads as broken, so types nobody offers
  // yet are left out — unless that would leave the section empty.
  const offered = rows.filter((r) => r.practitionerCount > 0);
  return offered.length > 0 ? offered : rows;
}

export async function searchPractitioners(
  params: PractitionerSearchParams = {}
): Promise<PractitionerSearchResult> {
  const supabase = await createClient();
  const locale = (await getLocale()) as Locale;
  const page = params.page ?? 1;
  const limit = params.limit ?? 12;
  const offset = (page - 1) * limit;

  // Build query for approved, publicly visible practitioners
  let query = supabase
    .from("practitioner_profiles")
    .select(`
      id,
      user_id,
      domain_ids,
      specialty_ids,
      price,
      pricing_model,
      city,
      area,
      average_rating,
      total_reviews,
      bio,
      profile_photo_url,
      languages,
      is_publicly_visible,
      verification_status,
      created_at,
      display_name,
      is_recommended,
      is_spa,
      has_protected_space
    `, { count: "exact" })
    .eq("verification_status", "approved")
    .eq("is_publicly_visible", true);

  // Only the area filter and free text need the area table.
  const areas = params.areaId || params.search?.trim() ? await fetchAreas() : [];

  // Location filters below each narrow to a set of ids. Repeated `id` filters
  // are ANDed by PostgREST, so an area and a city (or radius) intersect.

  // Client notes 2026-10-04 §6 — "near my location": the browser's position
  // and a radius, measured to every clinic. It replaces the city filter.
  const near = nearPointOf(params);
  let radiusIds: string[] | null = null;
  if (near) {
    radiusIds = await practitionerIdsNearPoint(
      near,
      isRadiusKm(params.radiusKm) ? params.radiusKm : NEAR_ME_DEFAULT_RADIUS_KM
    );
    if (radiusIds.length === 0) {
      return { practitioners: [], total: 0, page, totalPages: 0 };
    }
    query = query.in("id", radiusIds);
  } else if (params.city && isRadiusKm(params.radiusKm)) {
    // QA 2026-09-28 §4 — city + radius. Resolved to the ids of practitioners
    // with a clinic inside the circle — around the geocoded centre with the
    // Maps key, the static table's centre without it. A city neither can
    // place falls back to the exact city match below.
    const centre =
      (isGeocodingEnabled() ? await geocodeCity(params.city) : null) ?? cityCentre(params.city);
    radiusIds = centre ? await practitionerIdsNearPoint(centre, params.radiusKm) : null;
    if (radiusIds && radiusIds.length === 0) {
      return { practitioners: [], total: 0, page, totalPages: 0 };
    }
    if (radiusIds) query = query.in("id", radiusIds);
  }

  // Filter by city — #7: any of the therapist's clinic cities. `city` alone
  // is only the first one, so a therapist's second clinic never matched.
  if (params.city && !radiusIds && !near) {
    const cityIds = await practitionerIdsInCities([params.city]);
    if (cityIds.length === 0) {
      return { practitioners: [], total: 0, page, totalPages: 0 };
    }
    query = query.in("id", cityIds);
  }

  // Client notes 2026-10-25 — the map area: a clinic inside the rectangle the
  // patient searched on the map. Null from the lookup means the frame holds
  // everyone, so nothing is narrowed.
  const mapArea = normaliseBounds(params.bounds);
  if (mapArea) {
    const mapAreaIds = await practitionerIdsInBounds(mapArea);
    if (mapAreaIds && mapAreaIds.length === 0) {
      return { practitioners: [], total: 0, page, totalPages: 0 };
    }
    if (mapAreaIds) query = query.in("id", mapAreaIds);
  }

  // PRD §6.2 — filter by area: a clinic in any city listed under it. An id
  // that no longer resolves shows nothing rather than silently widening the
  // search back to everyone.
  if (params.areaId) {
    const areaIds = await practitionerIdsInArea(areas, params.areaId);
    if (!areaIds || areaIds.length === 0) {
      return { practitioners: [], total: 0, page, totalPages: 0 };
    }
    query = query.in("id", areaIds);
  }

  // Figma "מיון לפי מגדר" — accepted by the sidebar all along and ignored
  // here, because the gender was only in auth metadata. Skipped (as before)
  // on a database the 2026-10 discovery migration hasn't reached yet.
  if ((params.gender === "male" || params.gender === "female") && (await hasGenderColumn(supabase))) {
    query = query.eq("gender", params.gender);
  }

  // Filter by language
  if (params.language) {
    query = query.contains("languages", [params.language]);
  }

  // Filter by price range
  if (params.minPrice !== undefined) {
    query = query.gte("price", params.minPrice);
  }
  if (params.maxPrice !== undefined) {
    query = query.lte("price", params.maxPrice);
  }

  // Filter by minimum rating
  if (params.minRating !== undefined) {
    query = query.gte("average_rating", params.minRating);
  }

  // Free text — the hero search bar and the discovery sidebar both send it.
  // It used to be accepted and silently ignored, so every search returned the
  // whole list.
  if (params.search?.trim()) {
    const clauses = await searchClauses(params.search.trim(), areas);
    // A term that matches nothing must show nothing, not everyone.
    if (clauses.length === 0) {
      return { practitioners: [], total: 0, page, totalPages: 0 };
    }
    query = query.or(clauses.join(","));
  }

  // Filter by domain
  if (params.domainId) {
    query = query.contains("domain_ids", [params.domainId]);
  }

  // Filter by specialty
  if (params.specialtyId) {
    query = query.contains("specialty_ids", [params.specialtyId]);
  }

  // #18.1 — filter by package. Two conditions have to hold: the therapist is
  // in the package model at all, and they offer at least one of the treatment
  // types the package unlocks. An empty `domain_ids` on the package is the
  // "Heali All" case (T1) — no type restriction, so only the model matters.
  if (params.packageId) {
    const { data: pkg } = await supabase
      .from("treatment_packages")
      // `*` so the specialty limit is read without naming a column a database
      // before the admin-panel migration doesn't have.
      .select("*")
      .eq("id", params.packageId)
      .maybeSingle();

    // An id that no longer resolves would otherwise silently widen the search
    // back to everyone, which reads as "the filter did nothing".
    if (!pkg) {
      return { practitioners: [], total: 0, page, totalPages: 0 };
    }

    query = query.eq("package_model_enabled", true);
    // Agreement §3.1 — the switch above is only the therapist's request; Heali
    // has to have approved them for the packages track too (lib/tracks.ts).
    query = query.eq("package_track_approved", true);

    const packageDomainIds = (pkg.domain_ids as string[] | null) ?? [];
    if (packageDomainIds.length > 0) {
      query = query.overlaps("domain_ids", packageDomainIds);
    }
    // A specialist package (client, 2026-09-11) — only therapists who offer at
    // least one of its specialties. Heali All carries none, so it keeps
    // everyone.
    const packageSpecialtyIds = Array.isArray(pkg.specialty_ids) ? (pkg.specialty_ids as string[]) : [];
    if (packageSpecialtyIds.length > 0) {
      query = query.overlaps("specialty_ids", packageSpecialtyIds);
    }
  }

  // Client notes 2026-10-04 — a package the patient holds: the same two
  // conditions, from what that purchase covers. Only the holder (or a family
  // member it was shared with) can filter by it; anything else shows nobody
  // rather than silently widening back to everyone.
  if (params.walletPackageId) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const held = user ? await redeemablePackageFor(user, params.walletPackageId) : null;
    if (!held) {
      return { practitioners: [], total: 0, page, totalPages: 0 };
    }
    query = query.eq("package_model_enabled", true).eq("package_track_approved", true);
    if (held.domainIds.length > 0) query = query.overlaps("domain_ids", held.domainIds);
    if (held.specialtyIds.length > 0) query = query.overlaps("specialty_ids", held.specialtyIds);
  }

  // Sorting
  switch (params.sortBy) {
    case "rating":
      query = query.order("average_rating", { ascending: false });
      break;
    case "price_asc":
      query = query.order("price", { ascending: true });
      break;
    case "price_desc":
      query = query.order("price", { ascending: false });
      break;
    case "newest":
      query = query.order("created_at", { ascending: false });
      break;
    default:
      query = query.order("average_rating", { ascending: false });
  }

  // Pagination
  query = query.range(offset, offset + limit - 1);

  const { data, count, error } = await query;

  if (error) {
    console.error("Search practitioners error:", error);
    return { practitioners: [], total: 0, page, totalPages: 0 };
  }

  // Fetch domain names for display
  const allDomainIds = [...new Set((data ?? []).flatMap((p: Record<string, unknown>) => (p.domain_ids as string[]) || []))];
  const practIds = (data ?? []).map((p: Record<string, unknown>) => p.id as string);

  // Names, availability badges and the card extras (specialties, price range)
  // for the whole page at once — client notes 2026-10-04 (part 3).
  const [domainsRes, availabilityMap, extras] = await Promise.all([
    allDomainIds.length > 0
      ? supabase.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).in("id", allDomainIds)
      : Promise.resolve({ data: [] }),
    fetchAvailabilityWindows(supabase, practIds),
    fetchCardExtras(
      supabase,
      (data ?? []).map((p: Record<string, unknown>) => ({
        id: p.id as string,
        specialty_ids: p.specialty_ids as string[] | null,
      })),
      locale
    ),
  ]);
  const domainMap = localisedNameMap(
    domainsRes.data as { id: string; name: string; name_en?: string | null }[] | null,
    locale
  );

  const practitioners: PractitionerListItem[] = (data ?? []).map((p: Record<string, unknown>) => {
    const domainIds = (p.domain_ids as string[]) || [];
    const extra = extras.get(p.id as string);

    return {
      id: p.id as string,
      userId: p.user_id as string,
      name: (p.display_name as string) ?? "",
      domainNames: domainIds.map((id: string) => domainMap.get(id) ?? "").filter(Boolean),
      price: Number(p.price) || 0,
      pricingModel: p.pricing_model as string,
      city: (p.city as string) ?? "",
      rating: `${Number(p.average_rating || 0).toFixed(1)}/5`,
      reviews: (p.total_reviews as number) ?? 0,
      availability: availabilityMap.get(p.id as string) ?? null,
      isRecommended: Boolean(p.is_recommended),
      isSpa: Boolean(p.is_spa),
      hasProtectedSpace: Boolean(p.has_protected_space),
      specialtyNames: extra?.specialtyNames ?? [],
      priceRange: extra?.priceRange ?? null,
      bio: (p.bio as string) ?? "",
      image: (p.profile_photo_url as string) ?? "",
      languages: (p.languages as string[]) ?? [],
    };
  });

  const total = count ?? 0;

  return {
    practitioners,
    total,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

export async function fetchFilterOptions() {
  const supabase = await createClient();
  const locale = (await getLocale()) as Locale;

  const [domainsRes, citiesRes, pricesRes, packagesRes, areas] = await Promise.all([
    // #18 — every active domain, so a category approved by admin (whether the
    // therapist proposed it or admin added it) shows up here with no code change.
    supabase
      .from("treatment_domains")
      .select(TAXONOMY_NAME_COLUMNS)
      .eq("is_active", true)
      .order("name"),
    // #7 — every city a published therapist works in, not just their first.
    supabase
      .from("practitioner_profiles")
      .select("city, clinic_cities")
      .eq("verification_status", "approved")
      .eq("is_publicly_visible", true),
    // #24 — the price slider's bounds come from what practitioners actually
    // charge rather than a hardcoded 0–500.
    supabase
      .from("practitioner_profiles")
      .select("price")
      .eq("verification_status", "approved")
      .eq("is_publicly_visible", true)
      .not("price", "is", null),
    // #18.1 — the package filter's options are the admin's package catalogue,
    // so adding or removing a package in admin changes the filter with no code
    // change. Shown to every patient, including those who own nothing yet.
    supabase
      .from("treatment_packages")
      .select("id, name, name_en, description, description_en")
      .order("name"),
    // PRD §6.2 — the area filter's options, each with the cities listed in it
    // so the city dropdown can narrow to the chosen area.
    fetchAreas(),
  ]);

  // The dropdown label follows the viewer's language while the option value
  // stays the id, so an English viewer reads English names and filtering is
  // unaffected by which name is displayed.
  const domains = (domainsRes.data ?? []).map(
    (d: { id: string; name: string; name_en?: string | null }) => ({
      id: d.id,
      name: localisedName(d, locale),
    })
  );
  const cities = [
    ...new Set(
      (citiesRes.data ?? []).flatMap((c: { city: string | null; clinic_cities: string[] | null }) => [
        c.city,
        ...(c.clinic_cities ?? []),
      ])
    ),
  ]
    .filter((c): c is string => Boolean(c))
    .sort((a, b) => a.localeCompare(b, "he"));

  const prices = (pricesRes.data ?? [])
    .map((r: { price: number | string }) => Number(r.price))
    .filter((n: number) => Number.isFinite(n) && n > 0);
  // Round outward to clean steps so the handle lands on sensible numbers, and
  // fall back to the old bounds when no practitioner has priced anything yet.
  const priceRange = prices.length
    ? {
        min: Math.floor(Math.min(...prices) / 10) * 10,
        max: Math.ceil(Math.max(...prices) / 10) * 10,
      }
    : { min: 0, max: 500 };

  const packages = (packagesRes.data ?? []).map(
    (p: { id: string; name: string; name_en?: string | null }) => ({
      id: p.id,
      name: localisedPackage(p, locale).name,
    })
  );

  // QA 2026-09-28 §4 — the radius filter and the map need the server-side
  // Maps key; without it the page behaves exactly as before.
  const geoEnabled = isGeocodingEnabled();

  return { domains, cities, areas, priceRange, packages, geoEnabled };
}

/** Enough for a city-wide map without turning one request into a crawl. */
const MAP_RESULT_LIMIT = 200;

export interface PractitionerMapItem extends PractitionerListItem {
  points: ClinicPoint[];
}

export interface PractitionerMapResult {
  practitioners: PractitionerMapItem[];
  /** The searched city's centre, to frame the map on when there are no pins. */
  centre: GeoPoint | null;
  /** How many matched the filters — can exceed what is pinned. */
  total: number;
}

/**
 * The map view on /discovery — QA 2026-09-28 §4. Same filters and the same
 * result set as the list (it goes through searchPractitioners), without the
 * paging, plus where each practitioner's clinics are.
 */
export async function fetchPractitionerMap(
  params: PractitionerSearchParams = {}
): Promise<PractitionerMapResult> {
  const near = nearPointOf(params);
  const [result, centre] = await Promise.all([
    searchPractitioners({ ...params, page: 1, limit: MAP_RESULT_LIMIT }),
    near ? Promise.resolve(near) : params.city
      ? isGeocodingEnabled() ? geocodeCity(params.city) : Promise.resolve(cityCentre(params.city))
      : Promise.resolve(null),
  ]);
  const ids = result.practitioners.map((p) => p.id);
  if (ids.length === 0) return { practitioners: [], centre, total: result.total };

  // Clinic columns stay out of the list query; only the map needs them.
  const { data: geoRows } = await createAdminClient()
    .from("practitioner_profiles")
    .select("id, city, clinic_cities, clinic_addresses")
    .in("id", ids);
  const points = await practitionerPoints((geoRows ?? []) as PractitionerGeoRow[]);

  return {
    practitioners: result.practitioners
      .map((p) => ({ ...p, points: points.get(p.id) ?? [] }))
      .filter((p) => p.points.length > 0),
    centre,
    total: result.total,
  };
}
