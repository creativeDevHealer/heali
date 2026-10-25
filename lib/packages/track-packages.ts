/**
 * Which packages a packages-track request is for — client notes 2026-10-25:
 * "When inviting a practitioner / receiving a request to join the packages
 * track — it must state WHICH package the practitioner wants to join."
 *
 * The request used to be the bare `package_model_enabled` switch. It now also
 * names packages (`practitioner_profiles.requested_package_ids`), and Heali's
 * approval records the ones it approved (`approved_package_ids`). See
 * db/migrations/2026-10-package-track-request.sql.
 *
 * No "server-only" here: the practitioner's picker filters the catalogue
 * against the treatment types being edited on the same screen, before they are
 * saved, so the relevance rule has to run in the browser too.
 */

/**
 * Who a catalogue package can be redeemed with (the admin packages screen):
 *  - all        — Heali All, every therapist on the packages track;
 *  - choice     — the buyer picks the field at checkout, Heali All included,
 *                 so it can reach any therapist;
 *  - specialist — only therapists in its treatment types / specialties.
 */
export type PackageReach = "all" | "choice" | "specialist";

export interface TrackPackageOption {
  id: string;
  /** In the reader's language. */
  name: string;
  reach: PackageReach;
  domainIds: string[];
  specialtyIds: string[];
  /** A specialist package's treatment types or specialties, for the label. */
  scopeNames: string[];
}

/** What a therapist offers, gathered from their treatment-type blocks. */
export interface OfferedScope {
  domainIds: string[];
  specialtyIds: string[];
}

export function packageReachOf(row: Record<string, unknown>): PackageReach {
  if (row.buyer_chooses_scope) return "choice";
  const domains = Array.isArray(row.domain_ids) ? row.domain_ids : [];
  const specialties = Array.isArray(row.specialty_ids) ? row.specialty_ids : [];
  return domains.length + specialties.length === 0 ? "all" : "specialist";
}

export function offeredScopeOf(
  blocks: readonly { domainId?: string | null; specialtyIds: readonly string[] }[]
): OfferedScope {
  return {
    domainIds: [...new Set(blocks.map((b) => b.domainId).filter((id): id is string => Boolean(id)))],
    specialtyIds: [...new Set(blocks.flatMap((b) => b.specialtyIds))],
  };
}

/**
 * Whether a package can ever send this therapist a booking — the same two
 * overlaps the discovery package filter applies (app/(public)/discovery):
 * a limit the package doesn't set is no limit.
 */
export function isPackageRelevantTo(
  pkg: Pick<TrackPackageOption, "reach" | "domainIds" | "specialtyIds">,
  offered: OfferedScope
): boolean {
  if (pkg.reach !== "specialist") return true;
  const domainOk =
    pkg.domainIds.length === 0 || pkg.domainIds.some((id) => offered.domainIds.includes(id));
  const specialtyOk =
    pkg.specialtyIds.length === 0 || pkg.specialtyIds.some((id) => offered.specialtyIds.includes(id));
  return domainOk && specialtyOk;
}

/** A uuid[] column read off a `*` row; absent (pre-migration) reads as empty. */
export function idListOf(value: unknown): string[] {
  return Array.isArray(value) ? (value as unknown[]).filter((v): v is string => typeof v === "string") : [];
}

/** What the practitioner's picker loads — `supported` is false before the migration. */
export interface PackageTrackOptions {
  supported: boolean;
  packages: TrackPackageOption[];
  /** What the saved request names. */
  requestedIds: string[];
  /** What Heali approved (or invited them to). */
  approvedIds: string[];
  trackApproved: boolean;
}

/** One package as the admin tracks panel shows it. */
export interface NamedPackage {
  id: string;
  name: string;
}
