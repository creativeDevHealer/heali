import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { cityCentre, distanceKm } from "@/lib/constants/city-coordinates";
import { geocodeCities, isGeocodingEnabled, type GeoPoint } from "./geocoding";
import { boundsCentre, boundsContain, type MapBounds } from "./bounds";

/**
 * Where a therapist's clinics are — QA 2026-09-28 §4 (map view and radius
 * filter).
 *
 * An address picked from Google Places at registration keeps the coordinates
 * Places returned (practitioner_clinic_locations). Everything else — clinics
 * entered before Places was switched on, admin edits, imports, a therapist with
 * only a city — is placed at the geocoded centre of its city and flagged
 * `approximate`, so the map can say so rather than pretend to street accuracy.
 */

export interface ClinicPoint extends GeoPoint {
  /** True when this is the city centre rather than the clinic's own address. */
  approximate: boolean;
}

/** The practitioner_profiles columns a location is derived from. */
export interface PractitionerGeoRow {
  id: string;
  city: string | null;
  clinic_cities: string[] | null;
  clinic_addresses: string[] | null;
}

/**
 * The string registration stores in clinic_addresses for a clinic — must stay
 * identical to the formatting in signUpPractitioner (app/(public)/auth/actions.ts),
 * since the two are matched by equality.
 */
export function formatClinicAddress(city: string, street: string): string {
  return street ? `${city} - ${street}` : city;
}

/** The city part of a stored "city - street" address. City names may contain a
 *  bare hyphen ("אום אל-פחם"); the separator is the spaced one. */
function cityOfAddress(address: string): string {
  const separator = address.indexOf(" - ");
  return (separator === -1 ? address : address.slice(0, separator)).trim();
}

function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

/**
 * Keep the Places coordinates of a new therapist's clinics. Best-effort by
 * design: called after the profile exists, and a failure here must never fail
 * the sign-up — the map falls back to the city centre.
 */
export async function saveClinicLocations(
  userId: string,
  clinics: { city: string; street: string; lat?: number; lng?: number }[]
): Promise<void> {
  const withCoordinates = clinics.filter((c) => c.city && isValidCoordinate(c.lat, c.lng));
  if (withCoordinates.length === 0) return;

  try {
    const admin = createAdminClient();
    const { data: profile } = await admin
      .from("practitioner_profiles")
      .select("id")
      .eq("user_id", userId)
      .maybeSingle();
    if (!profile) return;

    const { error } = await admin.from("practitioner_clinic_locations").upsert(
      withCoordinates.map((c) => ({
        practitioner_id: profile.id as string,
        address: formatClinicAddress(c.city, c.street),
        city: c.city,
        lat: c.lat!,
        lng: c.lng!,
        source: "places",
        updated_at: new Date().toISOString(),
      })),
      { onConflict: "practitioner_id,address" }
    );
    if (error) console.error("[clinic-locations] save failed:", error.message);
  } catch (err) {
    console.error("[clinic-locations] save threw:", err);
  }
}

/** Ids per PostgREST `in` filter — keeps each request URL a sensible length. */
const IN_FILTER_CHUNK = 150;

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Every clinic point for each practitioner. Practitioners that can't be placed
 * at all (no city, or a city Google doesn't know) get no entry.
 */
export async function practitionerPoints(
  rows: PractitionerGeoRow[]
): Promise<Map<string, ClinicPoint[]>> {
  const result = new Map<string, ClinicPoint[]>();
  if (rows.length === 0) return result;

  // Exact coordinates captured from Places, by practitioner then address.
  // Read in slices: the ids travel in the request URL.
  const exact = new Map<string, Map<string, GeoPoint>>();
  const admin = createAdminClient();
  const ids = rows.map((r) => r.id);
  const slices = await Promise.all(
    chunk(ids, IN_FILTER_CHUNK).map((slice) =>
      admin
        .from("practitioner_clinic_locations")
        .select("practitioner_id, address, lat, lng")
        .in("practitioner_id", slice)
    )
  );
  const failed = slices.find((r) => r.error);
  if (failed?.error) {
    // Table not there yet — every clinic is placed by its city instead.
    console.error("[clinic-locations] read failed:", failed.error.message);
  }
  const saved = slices.flatMap((r) => r.data ?? []);
  for (const row of saved as { practitioner_id: string; address: string; lat: number; lng: number }[]) {
    const byAddress = exact.get(row.practitioner_id) ?? new Map<string, GeoPoint>();
    byAddress.set(row.address, { lat: row.lat, lng: row.lng });
    exact.set(row.practitioner_id, byAddress);
  }

  // What each practitioner needs: an exact point per address where one was
  // captured, a city for everything else.
  const plans = rows.map((row) => {
    const addresses = (row.clinic_addresses ?? []).filter(Boolean);
    const precise: GeoPoint[] = [];
    const cities: string[] = [];
    if (addresses.length > 0) {
      for (const address of addresses) {
        const point = exact.get(row.id)?.get(address);
        if (point) precise.push(point);
        else cities.push(cityOfAddress(address));
      }
    } else {
      const clinicCities = (row.clinic_cities ?? []).filter(Boolean);
      cities.push(...(clinicCities.length > 0 ? clinicCities : row.city ? [row.city] : []));
    }
    return { id: row.id, precise, cities };
  });

  const centres = isGeocodingEnabled()
    ? await geocodeCities(plans.flatMap((p) => p.cities))
    : new Map<string, GeoPoint>();

  for (const plan of plans) {
    const points: ClinicPoint[] = [
      ...plan.precise.map((p) => ({ ...p, approximate: false })),
      ...plan.cities.flatMap((city) => {
        const centre = centres.get(city) ?? cityCentre(city);
        return centre ? [{ ...centre, approximate: true }] : [];
      }),
    ];
    // Two clinics in one city would otherwise stack two identical pins.
    const unique = points.filter(
      (p, i) => points.findIndex((q) => q.lat === p.lat && q.lng === p.lng) === i
    );
    if (unique.length > 0) result.set(plan.id, unique);
  }
  return result;
}

/** Upper bound on practitioners scanned for the radius filter. */
const RADIUS_SCAN_LIMIT = 2000;
/**
 * The ids end up in a PostgREST `in` filter, i.e. in the request URL, so the
 * list is capped — nearest first. Far above today's catalogue; past it, this
 * wants a PostGIS query instead.
 */
const RADIUS_MAX_IDS = 300;
/**
 * Paging through radius results would otherwise rescan every practitioner per
 * page; a minute-old picture of where clinics are is plenty.
 */
const RADIUS_SCAN_TTL_MS = 60 * 1000;
let radiusScan: { at: number; points: Map<string, ClinicPoint[]>; scanned: number } | null = null;

/**
 * Every approved, public practitioner's clinic points — the same points the
 * map pins (practitionerPoints), cached for a minute and shared by the radius
 * and map-area filters. `scanned` counts the practitioners read, placed or
 * not. Null when the read failed.
 */
async function scanClinicPoints(): Promise<{ points: Map<string, ClinicPoint[]>; scanned: number } | null> {
  if (radiusScan && Date.now() - radiusScan.at < RADIUS_SCAN_TTL_MS) return radiusScan;
  const { data, error } = await createAdminClient()
    .from("practitioner_profiles")
    .select("id, city, clinic_cities, clinic_addresses")
    .eq("verification_status", "approved")
    .eq("is_publicly_visible", true)
    .limit(RADIUS_SCAN_LIMIT);
  if (error) {
    console.error("[clinic-locations] radius scan failed:", error.message);
    return null;
  }
  const rows = (data ?? []) as PractitionerGeoRow[];
  radiusScan = { at: Date.now(), points: await practitionerPoints(rows), scanned: rows.length };
  return radiusScan;
}

/**
 * Ids of approved, public practitioners with a clinic within `radiusKm` of
 * `centre`. Null when there's nothing to measure with (no key, the city can't
 * be geocoded) so the caller can fall back to an exact city match.
 */
export async function practitionerIdsWithin(
  centre: GeoPoint,
  radiusKm: number
): Promise<string[] | null> {
  if (!isGeocodingEnabled()) return null;
  const scan = await scanClinicPoints();
  if (!scan) return null;
  const within: { id: string; km: number }[] = [];
  for (const [id, list] of scan.points) {
    const km = Math.min(...list.map((p) => distanceKm(centre, p)));
    if (km <= radiusKm) within.push({ id, km });
  }
  if (within.length > RADIUS_MAX_IDS) {
    console.warn("[clinic-locations] radius matched", within.length, "— keeping the nearest", RADIUS_MAX_IDS);
  }
  return within
    .sort((a, b) => a.km - b.km)
    .slice(0, RADIUS_MAX_IDS)
    .map((w) => w.id);
}

/**
 * Practitioners with a clinic within `radiusKm` of a point the patient's
 * browser reported — "near my location" (client notes 2026-10-04 §6), nearest
 * first.
 *
 * With the Maps key, the geocoded clinic points above. Without it — the live
 * site today: geocode_cache is empty — each clinic is placed at its city's
 * centre from the static table (lib/constants/city-coordinates.ts), so the
 * filter works at city accuracy with no API at all. It used to stop at the
 * nearest city's exact name, which matched nobody unless a therapist worked
 * in that very city. A city the table doesn't list can't be placed and is
 * left out.
 */
export async function practitionerIdsNearPoint(centre: GeoPoint, radiusKm: number): Promise<string[]> {
  const geocoded = await practitionerIdsWithin(centre, radiusKm);
  if (geocoded) return geocoded;

  const { data, error } = await createAdminClient()
    .from("practitioner_profiles")
    .select("id, city, clinic_cities, clinic_addresses")
    .eq("verification_status", "approved")
    .eq("is_publicly_visible", true)
    .limit(RADIUS_SCAN_LIMIT);
  if (error) {
    console.error("[clinic-locations] near-point scan failed:", error.message);
    return [];
  }

  const within: { id: string; km: number }[] = [];
  for (const row of (data ?? []) as PractitionerGeoRow[]) {
    const cities = [
      ...(row.clinic_addresses ?? []).filter(Boolean).map(cityOfAddress),
      ...(row.clinic_cities ?? []),
      row.city ?? "",
    ].filter(Boolean);
    const distances = cities
      .map((city) => cityCentre(city))
      .filter((point): point is GeoPoint => point !== null)
      .map((point) => distanceKm(centre, point));
    if (distances.length === 0) continue;
    const km = Math.min(...distances);
    if (km <= radiusKm) within.push({ id: row.id, km });
  }
  return within
    .sort((a, b) => a.km - b.km)
    .slice(0, RADIUS_MAX_IDS)
    .map((w) => w.id);
}

/**
 * Practitioners with a clinic inside a map rectangle — client notes
 * 2026-10-25, the map's "search this area". Measured against exactly the
 * points the map pins (exact Places coordinates, else the city's centre), with
 * or without the Maps key, so what the list keeps is what the map shows inside
 * the frame.
 *
 * Null means "no narrowing": the rectangle holds every practitioner there is
 * (the whole country in view), which also keeps a country-wide frame from
 * becoming a few hundred ids in the request URL. Past RADIUS_MAX_IDS the ones
 * nearest the frame's centre are kept, as the radius filter does.
 */
export async function practitionerIdsInBounds(bounds: MapBounds): Promise<string[] | null> {
  const scan = await scanClinicPoints();
  // Nothing to measure with: an empty list rather than silently everyone.
  if (!scan) return [];
  const centre = boundsCentre(bounds);
  const inside: { id: string; km: number }[] = [];
  for (const [id, list] of scan.points) {
    const hits = list.filter((point) => boundsContain(bounds, point));
    if (hits.length > 0) inside.push({ id, km: Math.min(...hits.map((p) => distanceKm(centre, p))) });
  }
  if (inside.length === scan.scanned && scan.scanned < RADIUS_SCAN_LIMIT) return null;
  if (inside.length > RADIUS_MAX_IDS) {
    console.warn("[clinic-locations] map area matched", inside.length, "— keeping the nearest", RADIUS_MAX_IDS);
  }
  return inside
    .sort((a, b) => a.km - b.km)
    .slice(0, RADIUS_MAX_IDS)
    .map((w) => w.id);
}
