import "server-only";

import type { User } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchSharedPackages } from "@/lib/packages/family";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedNameMap,
  localisedSnapshotName,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";

/**
 * Which packages a patient can book with, and with whom — client notes
 * 2026-10-04: show the patient clearly which packages they hold, and make
 * "מימוש טיפול" lead to the therapists that package can be used with.
 *
 * A package is read from the patient's own row, never from the catalogue: the
 * purchase snapshots what it covers (P60.1), and a "customer chooses" package
 * covers whatever field was picked at checkout, which the catalogue row
 * doesn't say. The booking flow checks the same snapshot
 * (fetchUsablePackages), so the list and the booking agree.
 */

type AuthUser = Pick<User, "id" | "email" | "email_confirmed_at">;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RedeemablePackage {
  id: string;
  /** The stored snapshot name; see localisedSnapshotName. */
  packageName: string;
  catalogueId: string | null;
  /** Empty = no treatment-type limit (Heali All). */
  domainIds: string[];
  /** Empty = no specialty limit. */
  specialtyIds: string[];
  remainingSessions: number;
  totalSessions: number;
  /** The holder's name when a family member shared it (Terms §8.5); null when it's the patient's own. */
  sharedBy: string | null;
}

function fromRow(row: Record<string, unknown>, sharedBy: string | null): RedeemablePackage {
  return {
    id: row.id as string,
    packageName: (row.package_name as string) ?? "",
    catalogueId: (row.package_id as string | null) ?? null,
    domainIds: (row.domain_ids as string[] | null) ?? [],
    specialtyIds: Array.isArray(row.specialty_ids) ? (row.specialty_ids as string[]) : [],
    remainingSessions: Number(row.remaining_sessions) || 0,
    totalSessions: Number(row.total_sessions) || 0,
    sharedBy,
  };
}

/**
 * One package this account may book with — its own, or one a family member
 * shared with it — or null (unknown id, someone else's, or cancelled).
 */
export async function redeemablePackageFor(
  user: AuthUser,
  patientPackageId: string
): Promise<RedeemablePackage | null> {
  if (!UUID.test(patientPackageId)) return null;
  const { data: row } = await createAdminClient()
    .from("patient_packages")
    .select("*")
    .eq("id", patientPackageId)
    .maybeSingle();
  if (!row || row.canceled_at) return null;
  if (row.patient_id === user.id) return fromRow(row, null);

  const shared = (await fetchSharedPackages(user)).find((s) => s.pkg.id === patientPackageId);
  return shared ? fromRow(row, shared.holderName) : null;
}

/** Every package this account can book with right now — sessions left, not cancelled. */
export async function heldPackages(user: AuthUser): Promise<RedeemablePackage[]> {
  const [{ data: own }, shared] = await Promise.all([
    createAdminClient()
      .from("patient_packages")
      .select("*")
      .eq("patient_id", user.id)
      .is("canceled_at", null)
      .gt("remaining_sessions", 0)
      .order("created_at", { ascending: false }),
    fetchSharedPackages(user),
  ]);
  return [
    ...((own ?? []) as Record<string, unknown>[]).map((row) => fromRow(row, null)),
    ...shared
      .filter((s) => Number(s.pkg.remaining_sessions) > 0 && !s.pkg.canceled_at)
      .map((s) => fromRow(s.pkg, s.holderName)),
  ];
}

export interface PackageLabels {
  /** The package's name in `locale`. */
  name: (pkg: RedeemablePackage) => string;
  /** What it can be booked for, in `locale` — "all treatments" when open. */
  coverage: (pkg: RedeemablePackage) => string;
}

/**
 * Display names for packages, resolved in one round trip. Specialties are the
 * narrower limit, so they name the package when set — as on the packages page.
 */
export async function packageLabels(locale: Locale): Promise<PackageLabels> {
  const admin = createAdminClient();
  const [{ data: catalogue }, { data: domains }, { data: specialties }, tPackages] =
    await Promise.all([
      admin.from("treatment_packages").select("id, name, name_en"),
      admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS),
      admin.from("specialties").select("id, name, name_en"),
      // The request’s own language — the same one `locale` was read from.
      getTranslations("packages"),
    ]);
  const catalogueById = new Map((catalogue ?? []).map((c) => [c.id as string, c]));
  const domainNames = localisedNameMap(domains, locale);
  const specialtyNames = localisedNameMap(specialties, locale);

  return {
    name: (pkg) =>
      localisedSnapshotName(
        pkg.packageName,
        pkg.catalogueId ? catalogueById.get(pkg.catalogueId) : null,
        locale
      ),
    coverage: (pkg) => {
      if (pkg.domainIds.length === 0 && pkg.specialtyIds.length === 0) {
        return tPackages("allTreatments");
      }
      const names =
        pkg.specialtyIds.length > 0
          ? pkg.specialtyIds.map((id) => specialtyNames.get(id))
          : pkg.domainIds.map((id) => domainNames.get(id));
      return names.filter(Boolean).join(", ") || "—";
    },
  };
}
