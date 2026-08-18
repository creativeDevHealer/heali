"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { getLocale } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import { TAXONOMY_NAME_COLUMNS, localisedName } from "@/lib/taxonomy/localised";

export interface SearchSuggestion {
  kind: "practitioner" | "domain" | "specialty";
  id: string;
  label: string;
}

/**
 * Autocomplete for the homepage search bar — patient note P4.
 *
 * Covers the three things the note says a patient types: a therapist name, a
 * treatment type, or a specialty. Types come first because picking one filters
 * discovery precisely, where a name match only narrows it by text.
 *
 * Only publicly visible, approved practitioners are suggested — a name that
 * leads to a profile the patient can't open is worse than no suggestion.
 */
export async function fetchSearchSuggestions(query: string): Promise<SearchSuggestion[]> {
  const term = query.trim();
  if (term.length < 2) return [];

  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;
  const pattern = `%${term}%`;

  /**
   * Match a taxonomy table on whichever name the viewer is likely typing.
   *
   * Two queries rather than one `.or()` string: PostgREST's `or` filter takes a
   * raw expression, and a search term containing a comma, quote or parenthesis
   * would either break the query or change its meaning. Two parameterised
   * `ilike`s cost one extra round trip and cannot be injected into.
   */
  const suggestFrom = async (table: "treatment_domains" | "specialties") => {
    const byColumn = await Promise.all(
      (["name", "name_en"] as const).map((column) =>
        admin
          .from(table)
          .select(TAXONOMY_NAME_COLUMNS)
          .eq("is_active", true)
          .ilike(column, pattern)
          .limit(5)
      )
    );
    // An English row whose Hebrew name also matched would otherwise appear twice.
    const seen = new Set<string>();
    return byColumn
      .flatMap((result) => result.data ?? [])
      .filter((row) => {
        const id = row.id as string;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .slice(0, 5);
  };

  const [domains, specialties, { data: practitioners }] = await Promise.all([
    suggestFrom("treatment_domains"),
    suggestFrom("specialties"),
    admin
      .from("practitioner_profiles")
      .select("id, display_name")
      .eq("verification_status", "approved")
      .eq("is_publicly_visible", true)
      .ilike("display_name", pattern)
      .limit(5),
  ]);

  return [
    ...(domains ?? []).map((d) => ({
      kind: "domain" as const,
      id: d.id as string,
      label: localisedName(d, locale),
    })),
    ...(specialties ?? []).map((s) => ({
      kind: "specialty" as const,
      id: s.id as string,
      label: localisedName(s, locale),
    })),
    ...(practitioners ?? [])
      .filter((p) => p.display_name)
      .map((p) => ({
        kind: "practitioner" as const,
        id: p.id as string,
        label: p.display_name as string,
      })),
  ];
}
