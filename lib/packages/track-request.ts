import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { localisedName, localisedPackage } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import {
  idListOf,
  packageReachOf,
  type NamedPackage,
  type OfferedScope,
  type PackageReach,
  type TrackPackageOption,
} from "./track-packages";

/**
 * Server half of "which package does the request name" — client notes
 * 2026-10-25. The pure rules live in ./track-packages.
 */

const REACH_ORDER: Record<PackageReach, number> = { all: 0, choice: 1, specialist: 2 };

/**
 * Every catalogue package a therapist could join, Heali All first. A
 * specialist package carries the names of what it is limited to, so the
 * therapist and the admin can tell two specialist packages apart.
 */
export async function fetchTrackPackageCatalogue(locale: Locale): Promise<TrackPackageOption[]> {
  const admin = createAdminClient();
  // `*` so a database before the specialty / package-choice migrations still
  // reads (those columns then read as "no limit").
  const { data: rows } = await admin.from("treatment_packages").select("*");
  if (!rows || rows.length === 0) return [];

  const domainIds = [...new Set(rows.flatMap((r) => idListOf(r.domain_ids)))];
  const specialtyIds = [...new Set(rows.flatMap((r) => idListOf(r.specialty_ids)))];
  const [domainsRes, specialtiesRes] = await Promise.all([
    domainIds.length > 0
      ? admin.from("treatment_domains").select("id, name, name_en").in("id", domainIds)
      : Promise.resolve({ data: [] as { id: string; name: string; name_en: string | null }[] }),
    specialtyIds.length > 0
      ? admin.from("specialties").select("id, name, name_en").in("id", specialtyIds)
      : Promise.resolve({ data: [] as { id: string; name: string; name_en: string | null }[] }),
  ]);
  const domainName = new Map((domainsRes.data ?? []).map((d) => [d.id as string, localisedName(d, locale)]));
  const specialtyName = new Map(
    (specialtiesRes.data ?? []).map((s) => [s.id as string, localisedName(s, locale)])
  );

  return rows
    .map((row): TrackPackageOption => {
      const reach = packageReachOf(row);
      const pkgDomains = idListOf(row.domain_ids);
      const pkgSpecialties = idListOf(row.specialty_ids);
      // Specialties are the narrower limit, so they name the package when set —
      // the same rule as the admin catalogue's badge.
      const scopeNames = (
        pkgSpecialties.length > 0
          ? pkgSpecialties.map((id) => specialtyName.get(id))
          : pkgDomains.map((id) => domainName.get(id))
      ).filter((n): n is string => Boolean(n));
      return {
        id: row.id as string,
        name: localisedPackage(row as { name: string; name_en?: string | null }, locale).name,
        reach,
        domainIds: pkgDomains,
        specialtyIds: pkgSpecialties,
        scopeNames,
      };
    })
    .sort((a, b) => REACH_ORDER[a.reach] - REACH_ORDER[b.reach] || a.name.localeCompare(b.name, "he"));
}

/** The ids, in catalogue order, with names; ids no longer in the catalogue drop out. */
export function namedPackages(ids: readonly string[], catalogue: readonly TrackPackageOption[]): NamedPackage[] {
  return catalogue.filter((p) => ids.includes(p.id)).map((p) => ({ id: p.id, name: p.name }));
}

/**
 * What a therapist offers, for the admin's invite list: every treatment-type
 * block they have (pending ones too — admin decides both together) plus the
 * approved arrays on the profile.
 */
export async function fetchOfferedScope(practitionerId: string, profile: Record<string, unknown>): Promise<OfferedScope> {
  const { data: blocks } = await createAdminClient()
    .from("practitioner_treatment_types")
    .select("domain_id, specialty_ids")
    .eq("practitioner_id", practitionerId);
  return {
    domainIds: [
      ...new Set([
        ...idListOf(profile.domain_ids),
        ...(blocks ?? []).map((b) => b.domain_id as string | null).filter((id): id is string => Boolean(id)),
      ]),
    ],
    specialtyIds: [
      ...new Set([...idListOf(profile.specialty_ids), ...(blocks ?? []).flatMap((b) => idListOf(b.specialty_ids))]),
    ],
  };
}
