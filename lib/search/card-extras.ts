import "server-only";

import { TAXONOMY_NAME_COLUMNS, localisedNameMap } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";

/**
 * The parts of a practitioner card that don't live on practitioner_profiles —
 * client notes 2026-10-04 (part 3): the therapist's specialties, and the range
 * of prices across their treatment types instead of the single profile price.
 *
 * Both come from the approved treatment-type blocks (the same rows the profile's
 * "treatments and prices" list shows), so a block still waiting for admin
 * doesn't widen the range or add a specialty. Two queries for a whole page of
 * cards, whatever its size.
 */

export interface CardExtras {
  /**
   * In the viewer's language: the profile's own specialties first, then any
   * an approved treatment type adds. Inactive or unknown ids are dropped.
   */
  specialtyNames: string[];
  /** Lowest and highest approved price; null when no block is approved yet. */
  priceRange: { min: number; max: number } | null;
}

export interface CardExtrasProfile {
  id: string;
  specialty_ids?: string[] | null;
}

type TypeRow = { practitioner_id: string; price: number | string | null; specialty_ids: string[] | null };

/**
 * Card extras for each profile, by id. `client` is whichever client the caller
 * listed the profiles with — the visitor's (RLS lets anyone read approved
 * blocks of a public profile) or the service role.
 */
export async function fetchCardExtras(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  profiles: CardExtrasProfile[],
  locale: Locale
): Promise<Map<string, CardExtras>> {
  const result = new Map<string, CardExtras>();
  if (profiles.length === 0) return result;

  const { data: typeRows } = await client
    .from("practitioner_treatment_types")
    .select("practitioner_id, price, specialty_ids")
    .in(
      "practitioner_id",
      profiles.map((p) => p.id)
    )
    .eq("status", "approved");
  const types = (typeRows ?? []) as TypeRow[];

  const typesByPractitioner = new Map<string, TypeRow[]>();
  for (const row of types) {
    const list = typesByPractitioner.get(row.practitioner_id) ?? [];
    list.push(row);
    typesByPractitioner.set(row.practitioner_id, list);
  }

  // Every practitioner's specialty ids, in display order, before one lookup.
  const specialtyIdsOf = new Map<string, string[]>();
  for (const p of profiles) {
    const ids = [
      ...(p.specialty_ids ?? []),
      ...(typesByPractitioner.get(p.id) ?? []).flatMap((t) => t.specialty_ids ?? []),
    ];
    specialtyIdsOf.set(p.id, [...new Set(ids)]);
  }
  const allSpecialtyIds = [...new Set([...specialtyIdsOf.values()].flat())];

  const { data: specialties } =
    allSpecialtyIds.length > 0
      ? await client
          .from("specialties")
          .select(TAXONOMY_NAME_COLUMNS)
          .in("id", allSpecialtyIds)
          .eq("is_active", true)
      : { data: [] };
  const specialtyNames = localisedNameMap(
    specialties as { id: string; name: string; name_en?: string | null }[] | null,
    locale
  );

  for (const p of profiles) {
    const prices = (typesByPractitioner.get(p.id) ?? [])
      .map((t) => Number(t.price))
      .filter((n) => Number.isFinite(n) && n > 0);
    result.set(p.id, {
      specialtyNames: [
        ...new Set(
          (specialtyIdsOf.get(p.id) ?? [])
            .map((id) => specialtyNames.get(id))
            .filter((name): name is string => Boolean(name))
        ),
      ],
      priceRange:
        prices.length > 0 ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
    });
  }
  return result;
}
