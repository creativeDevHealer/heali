import type { PractitionerSearchParams } from "@/app/(public)/discovery/actions";
import { WALLET_PACKAGE_PARAM } from "@/lib/packages/redeem-link";
import { NEAR_ME_DEFAULT_RADIUS_KM, isRadiusKm } from "@/lib/maps/radius";
import { boundsKey, parseBoundsKey } from "@/lib/maps/bounds";

/**
 * /discovery's filters live in its address — client notes 2026-10-04 (part 3):
 * a filtered list is a link that can be copied and shared, and a reload,
 * back/forward or returning from a profile shows the same list. The page reads
 * every filter from the query string and writes changes back to it; nothing
 * about the list is kept anywhere else.
 *
 * Readable on purpose: only what differs from the default is written, and the
 * names the site already links with (?search=, ?domainId=, ?specialtyId=,
 * ?packageId=, ?walletPackageId=, ?matched=1) keep their meaning.
 *
 * Client-safe: no runtime imports beyond plain helpers.
 */

export const DISCOVERY_PAGE_SIZE = 12;

export type DiscoveryView = "list" | "map";
export type DiscoverySort = NonNullable<PractitionerSearchParams["sortBy"]>;

export const DEFAULT_SORT: DiscoverySort = "rating";
const SORTS: readonly DiscoverySort[] = ["rating", "price_asc", "price_desc", "newest"];

export interface DiscoveryUrlState {
  /** What the list is filtered, sorted and paged by — also its query key. */
  params: PractitionerSearchParams;
  view: DiscoveryView;
  /** `?matched=1` — arrived from the questionnaire's results; only the heading changes. */
  matched: boolean;
}

/** The query-string name of each setting. */
const NAMES = {
  search: "search",
  domainId: "domainId",
  specialtyId: "specialtyId",
  packageId: "packageId",
  walletPackageId: WALLET_PACKAGE_PARAM,
  areaId: "areaId",
  city: "city",
  radiusKm: "radius",
  /** "lat,lng" of "near my location". */
  near: "near",
  /** "south,west,north,east" of the map's "search this area" (client notes 2026-10-25). */
  bounds: "bbox",
  gender: "gender",
  language: "language",
  minPrice: "minPrice",
  maxPrice: "maxPrice",
  minRating: "minRating",
  sortBy: "sort",
  page: "page",
  view: "view",
  matched: "matched",
} as const;

/** Older links carried a category or domain name instead of an id; read as free text. */
const LEGACY_SEARCH_NAMES = ["category", "domain"] as const;

/**
 * "Near my location" goes into a link that may be shared, so the position is
 * rounded to two decimals (about a kilometre) — plenty for a 5 km+ radius, and
 * not someone's front door. The list is searched from the rounded point too,
 * so the link reproduces it exactly.
 */
export function roundCoordinate(value: number): number {
  return Math.round(value * 100) / 100;
}

type ParamSource = Pick<URLSearchParams, "get">;

function textParam(source: ParamSource, name: string): string | undefined {
  const value = source.get(name)?.trim();
  return value ? value.slice(0, 200) : undefined;
}

function positiveParam(source: ParamSource, name: string): number | undefined {
  const raw = source.get(name)?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function nearParam(source: ParamSource): { lat: number; lng: number } | null {
  const [lat, lng] = (source.get(NAMES.near) ?? "").split(",").map((part) => Number(part.trim()));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return { lat: roundCoordinate(lat), lng: roundCoordinate(lng) };
}

/** The list a query string describes. Anything malformed is ignored, not an error. */
export function parseDiscoveryUrl(source: ParamSource): DiscoveryUrlState {
  const near = nearParam(source);
  const city = near ? undefined : textParam(source, NAMES.city);
  const radius = positiveParam(source, NAMES.radiusKm);
  const sort = source.get(NAMES.sortBy) as DiscoverySort | null;
  const gender = source.get(NAMES.gender);
  const page = positiveParam(source, NAMES.page);
  const minRating = positiveParam(source, NAMES.minRating);

  return {
    params: {
      page: page ? Math.floor(page) : 1,
      limit: DISCOVERY_PAGE_SIZE,
      sortBy: sort && SORTS.includes(sort) ? sort : DEFAULT_SORT,
      search:
        textParam(source, NAMES.search) ??
        LEGACY_SEARCH_NAMES.map((name) => textParam(source, name)).find(Boolean),
      domainId: textParam(source, NAMES.domainId),
      specialtyId: textParam(source, NAMES.specialtyId),
      packageId: textParam(source, NAMES.packageId),
      walletPackageId: textParam(source, NAMES.walletPackageId),
      areaId: textParam(source, NAMES.areaId),
      city,
      nearLat: near?.lat,
      nearLng: near?.lng,
      bounds: parseBoundsKey(source.get(NAMES.bounds)) ?? undefined,
      // A radius needs a centre; "near me" without one uses the same default
      // the search does.
      radiusKm: isRadiusKm(radius) && (near || city) ? radius : near ? NEAR_ME_DEFAULT_RADIUS_KM : undefined,
      gender: gender === "male" || gender === "female" ? gender : undefined,
      language: textParam(source, NAMES.language),
      minPrice: positiveParam(source, NAMES.minPrice),
      maxPrice: positiveParam(source, NAMES.maxPrice),
      minRating: minRating !== undefined ? Math.min(minRating, 5) : undefined,
    },
    view: source.get(NAMES.view) === "map" ? "map" : "list",
    matched: source.get(NAMES.matched) === "1",
  };
}

/** The query string for a list — defaults left out, so the link stays short. */
export function discoveryQueryString({ params: p, view, matched }: DiscoveryUrlState): string {
  const query = new URLSearchParams();
  const put = (name: string, value: string | number | undefined | null) => {
    if (value !== undefined && value !== null && value !== "") query.set(name, String(value));
  };

  put(NAMES.search, p.search?.trim());
  put(NAMES.domainId, p.domainId);
  put(NAMES.specialtyId, p.specialtyId);
  put(NAMES.packageId, p.packageId);
  put(NAMES.walletPackageId, p.walletPackageId);
  put(NAMES.areaId, p.areaId);
  const near =
    typeof p.nearLat === "number" && typeof p.nearLng === "number"
      ? `${roundCoordinate(p.nearLat)},${roundCoordinate(p.nearLng)}`
      : undefined;
  if (near) {
    put(NAMES.near, near);
    if (p.radiusKm !== NEAR_ME_DEFAULT_RADIUS_KM) put(NAMES.radiusKm, p.radiusKm);
  } else {
    put(NAMES.city, p.city);
    if (p.city) put(NAMES.radiusKm, p.radiusKm);
  }
  if (p.bounds) put(NAMES.bounds, boundsKey(p.bounds));
  put(NAMES.gender, p.gender);
  put(NAMES.language, p.language);
  put(NAMES.minPrice, p.minPrice);
  put(NAMES.maxPrice, p.maxPrice);
  put(NAMES.minRating, p.minRating);
  if (p.sortBy && p.sortBy !== DEFAULT_SORT) put(NAMES.sortBy, p.sortBy);
  if (p.page && p.page > 1) put(NAMES.page, p.page);
  if (view === "map") put(NAMES.view, "map");
  if (matched) put(NAMES.matched, "1");
  // "near=32.08,34.78" rather than "near=32.08%2C34.78" — a comma is safe in
  // a query string, and the link is meant to be read.
  return query.toString().replaceAll("%2C", ",");
}

/** Two query strings that mean the same thing compare equal (e.g. "," vs "%2C"). */
export function sameQuery(a: string, b: string): boolean {
  return new URLSearchParams(a).toString() === new URLSearchParams(b).toString();
}
