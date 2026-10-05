import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { ISRAEL_CITIES, citySpellings, normalizeCityName } from "@/lib/constants/israel-cities";

/**
 * Where a therapist works, for search and matching — PRD §6.2: "each area
 * contains a list of cities and is used to search practitioners".
 *
 * Areas and their cities come only from the seeded `areas` / `cities` tables.
 * A city that isn't listed under any area simply belongs to none: nothing here
 * guesses one, so an area search can only ever be as complete as that table.
 *
 * A therapist can work in several cities. `city` is only the first of them
 * (kept for the card and older rows); `clinic_cities` holds all of them — and
 * is empty on some older profiles — so every lookup below checks both.
 */

export interface AreaOption {
  id: string;
  name: string;
  /** City names exactly as the `cities` table spells them. */
  cities: string[];
}

/** Every area with its cities, alphabetical. Public data, read server-side. */
export async function fetchAreas(): Promise<AreaOption[]> {
  const admin = createAdminClient();
  const [{ data: areas }, { data: cities }] = await Promise.all([
    admin.from("areas").select("id, name").order("name"),
    admin.from("cities").select("name, area_id"),
  ]);

  const citiesByArea = new Map<string, string[]>();
  for (const c of (cities ?? []) as { name: string; area_id: string }[]) {
    const list = citiesByArea.get(c.area_id) ?? [];
    list.push(c.name);
    citiesByArea.set(c.area_id, list);
  }

  return ((areas ?? []) as { id: string; name: string }[]).map((a) => ({
    id: a.id,
    name: a.name,
    cities: (citiesByArea.get(a.id) ?? []).sort((x, y) => x.localeCompare(y, "he")),
  }));
}

/** The area a city is listed under, spelling-tolerant; null when none lists it. */
export function areaOfCity(areas: AreaOption[], city: string): AreaOption | null {
  const wanted = normalizeCityName(city);
  if (!wanted) return null;
  return areas.find((a) => a.cities.some((c) => normalizeCityName(c) === wanted)) ?? null;
}

/**
 * One value for a PostgREST `in` list or a Postgres array literal. Both read a
 * double-quoted value with backslash escapes, so a name containing a comma, a
 * brace or a quote stays one value instead of changing the filter.
 */
function quoted(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function publicProfiles() {
  return createAdminClient()
    .from("practitioner_profiles")
    .select("id")
    .eq("verification_status", "approved")
    .eq("is_publicly_visible", true);
}

type IdRows = { data: { id: string }[] | null };

const idsOf = (results: IdRows[]) => [
  ...new Set(results.flatMap((r) => (r.data ?? []).map((row) => row.id))),
];

/**
 * Approved, publicly visible therapists with a clinic in any of `cities` —
 * whether it is their first city or one of the others.
 */
export async function practitionerIdsInCities(cities: string[]): Promise<string[]> {
  // Exact match, so every spelling a profile may hold — "תל אביב" and the
  // register's "תל אביב - יפו" both name the same city (client notes 2026-10-04).
  const names = [...new Set(cities.flatMap(citySpellings).filter(Boolean))];
  if (names.length === 0) return [];

  const list = names.map(quoted).join(",");
  const results = await Promise.all([
    publicProfiles().filter("city", "in", `(${list})`),
    publicProfiles().filter("clinic_cities", "ov", `{${list}}`),
  ]);
  return idsOf(results as IdRows[]);
}

/**
 * Therapists in an area: a clinic in one of the area's cities, or the area set
 * on the profile itself. Null when the id isn't a known area, so the caller
 * can show nothing rather than silently dropping the filter.
 */
export async function practitionerIdsInArea(
  areas: AreaOption[],
  areaId: string
): Promise<string[] | null> {
  const area = areas.find((a) => a.id === areaId);
  if (!area) return null;

  const [inCities, byProfileArea] = await Promise.all([
    practitionerIdsInCities(area.cities),
    publicProfiles().eq("area", area.name),
  ]);
  return [...new Set([...inCities, ...idsOf([byProfileArea as IdRows])])];
}

/**
 * City names a free-text term could mean — every listed city (the fixed
 * registration list plus the area table) whose name contains it, compared
 * spelling-tolerantly. Capped: a two-letter term shouldn't expand into a
 * hundred-city filter.
 */
export function citiesMatching(term: string, areas: AreaOption[], limit = 30): string[] {
  const wanted = normalizeCityName(term);
  if (wanted.length < 2) return [];
  const known = new Set([...ISRAEL_CITIES, ...areas.flatMap((a) => a.cities)]);
  return [...known].filter((c) => normalizeCityName(c).includes(wanted)).slice(0, limit);
}
