import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeCityName } from "@/lib/constants/israel-cities";
import { isPlacesEnabled } from "./places";

/**
 * City centres from the Google Geocoding API — QA 2026-09-28 §4 (radius filter
 * and map view).
 *
 * The radius filter measures from the centre of the city the patient picked,
 * and the map pins a clinic whose exact address was never captured (entered
 * before Places was switched on, or edited by admin) at its city's centre.
 * Both need real coordinates, and none are invented or kept in code: each city
 * is geocoded server-side the first time it is needed and remembered in the
 * `geocode_cache` table, so a city costs one API call ever, not one per search.
 *
 * Three layers, cheapest first: this server instance's memory, the table, the
 * API. A city Google can't place is cached as `zero_results` and retried after
 * a month; a transient error (timeout, quota) is never cached, so the next
 * request simply tries again. If the table is missing (migration not run yet)
 * the memory layer still works and nothing breaks.
 *
 * Same key as the Places wrapper (GOOGLE_MAPS_API_KEY) — the Geocoding API has
 * to be enabled on it. Without the key every lookup returns nothing, and the
 * callers hide the features that need coordinates.
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

const GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json";
const REQUEST_TIMEOUT_MS = 5000;
/** How many cities one request may look up; the rest wait for the next one. */
const MAX_LOOKUPS_PER_CALL = 40;
const CONCURRENCY = 6;
const ZERO_RESULT_RETRY_MS = 30 * 24 * 60 * 60 * 1000;
const MEMORY_TTL_MS = 6 * 60 * 60 * 1000;

const memory = new Map<string, { point: GeoPoint | null; at: number }>();

export function isGeocodingEnabled(): boolean {
  return isPlacesEnabled();
}

function cityKey(city: string): string {
  return `city:${normalizeCityName(city)}`;
}

interface GeocodeResult {
  status: "ok" | "zero_results";
  point: GeoPoint | null;
  formattedAddress: string | null;
  placeId: string | null;
}

/** One API call. Null on a transient failure — which must not be cached. */
async function geocodeCityRemote(city: string): Promise<GeocodeResult | null> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return null;
  const params = new URLSearchParams({
    address: city,
    // Israeli settlements only, and Hebrew names match the stored spellings.
    components: "country:IL",
    region: "il",
    language: "he",
    key,
  });

  try {
    const res = await fetch(`${GEOCODE_URL}?${params}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error("[geocode] HTTP", res.status, "for", city);
      return null;
    }
    const json = (await res.json()) as {
      status?: string;
      results?: {
        formatted_address?: string;
        place_id?: string;
        types?: string[];
        geometry?: { location?: { lat?: number; lng?: number } };
      }[];
    };

    if (json.status === "ZERO_RESULTS") {
      return { status: "zero_results", point: null, formattedAddress: null, placeId: null };
    }
    if (json.status !== "OK") {
      console.error("[geocode] status", json.status, "for", city);
      return null;
    }

    const first = json.results?.[0];
    const lat = first?.geometry?.location?.lat;
    const lng = first?.geometry?.location?.lng;
    // An unrecognised name comes back as the whole country; a pin in the
    // middle of Israel is worse than no pin, so that counts as not found.
    if (!first || first.types?.includes("country") || typeof lat !== "number" || typeof lng !== "number") {
      return { status: "zero_results", point: null, formattedAddress: null, placeId: null };
    }
    return {
      status: "ok",
      point: { lat, lng },
      formattedAddress: first.formatted_address ?? null,
      placeId: first.place_id ?? null,
    };
  } catch (err) {
    console.error("[geocode] failed for", city, err);
    return null;
  }
}

/** Run `task` over `items` with at most `limit` in flight. */
async function mapWithConcurrency<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Centres for a set of city names, keyed by the name as given. Cities that
 * can't be placed (yet) are simply absent from the map.
 */
export async function geocodeCities(cities: readonly string[]): Promise<Map<string, GeoPoint>> {
  const found = new Map<string, GeoPoint>();
  if (!isGeocodingEnabled()) return found;

  const byKey = new Map<string, string[]>();
  for (const city of cities) {
    const trimmed = city?.trim();
    if (!trimmed) continue;
    const key = cityKey(trimmed);
    byKey.set(key, [...(byKey.get(key) ?? []), trimmed]);
  }
  const resolve = (key: string, point: GeoPoint | null) => {
    if (!point) return;
    for (const name of byKey.get(key) ?? []) found.set(name, point);
  };

  // 1. Memory.
  const now = Date.now();
  let missing: string[] = [];
  for (const key of byKey.keys()) {
    const hit = memory.get(key);
    if (hit && now - hit.at < MEMORY_TTL_MS) resolve(key, hit.point);
    else missing.push(key);
  }
  if (missing.length === 0) return found;

  // 2. The cache table — in slices, since the keys travel in the request URL.
  const admin = createAdminClient();
  const slices = await Promise.all(
    Array.from({ length: Math.ceil(missing.length / 80) }, (_, i) =>
      admin
        .from("geocode_cache")
        .select("query, status, lat, lng, updated_at")
        .in("query", missing.slice(i * 80, i * 80 + 80))
    )
  );
  const error = slices.find((r) => r.error)?.error ?? null;
  const rows = slices.flatMap((r) => r.data ?? []);
  if (error) {
    console.error("[geocode] cache read failed:", error.message);
  } else {
    const stillMissing: string[] = [];
    const rowByKey = new Map(
      rows.map((r: { query: string; status: string; lat: number | null; lng: number | null; updated_at: string }) => [
        r.query,
        r,
      ])
    );
    for (const key of missing) {
      const row = rowByKey.get(key);
      if (row?.status === "ok" && row.lat !== null && row.lng !== null) {
        const point = { lat: row.lat, lng: row.lng };
        memory.set(key, { point, at: now });
        resolve(key, point);
      } else if (row?.status === "zero_results" && now - new Date(row.updated_at).getTime() < ZERO_RESULT_RETRY_MS) {
        memory.set(key, { point: null, at: now });
      } else {
        stillMissing.push(key);
      }
    }
    missing = stillMissing;
  }
  if (missing.length === 0) return found;

  // 3. The API — bounded, so one request never waits on dozens of lookups.
  const toLookUp = missing.slice(0, MAX_LOOKUPS_PER_CALL);
  const results = await mapWithConcurrency(toLookUp, CONCURRENCY, async (key) => {
    const name = byKey.get(key)?.[0] ?? "";
    return { key, result: await geocodeCityRemote(name) };
  });

  const toStore: Record<string, string | number | null>[] = [];
  for (const { key, result } of results) {
    if (!result) continue;
    memory.set(key, { point: result.point, at: now });
    resolve(key, result.point);
    toStore.push({
      query: key,
      status: result.status,
      lat: result.point?.lat ?? null,
      lng: result.point?.lng ?? null,
      formatted_address: result.formattedAddress,
      place_id: result.placeId,
      updated_at: new Date().toISOString(),
    });
  }
  if (toStore.length > 0 && !error) {
    const { error: writeError } = await admin.from("geocode_cache").upsert(toStore, { onConflict: "query" });
    if (writeError) console.error("[geocode] cache write failed:", writeError.message);
  }

  return found;
}

export async function geocodeCity(city: string): Promise<GeoPoint | null> {
  return (await geocodeCities([city])).get(city.trim()) ?? null;
}
