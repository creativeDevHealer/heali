import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { idListOf } from "@/lib/packages/track-packages";

/**
 * Tracks — Therapist Agreement §3.1–3.2. Heali approves each therapist for the
 * packages track, the private-treatments track, or both, and may move them
 * between tracks at any time.
 *
 *  - Private track: `private_track_approved` (default true — every therapist
 *    worked privately before tracks existed).
 *  - Packages track: the therapist asks with their own "join the package model"
 *    switch (`package_model_enabled`), and Heali approves with
 *    `package_track_approved`. They are on the track only when both are true —
 *    an approval doesn't enrol someone who never asked, and a request doesn't
 *    enrol anyone Heali hasn't approved.
 *
 * Client notes 2026-10-25 — the request names WHICH packages
 * (`requested_package_ids`), and an approval or an invite records the ones
 * Heali approved (`approved_package_ids`). Being on the track is still the two
 * booleans above; the package lists say what the request and the approval
 * were for. lib/packages/track-packages.ts.
 */

export type Track = "package" | "private";

export interface TrackState {
  /** The therapist's own request (the profile switch). */
  packageRequested: boolean;
  packageApproved: boolean;
  privateApproved: boolean;
  /** Requested and approved: bookable with a package, listed by the package filter. */
  onPackageTrack: boolean;
  onPrivateTrack: boolean;
  /** The packages the request names. Empty before the 2026-10 request migration. */
  requestedPackageIds: string[];
  /** The packages Heali approved or invited the therapist to. */
  approvedPackageIds: string[];
  /** False until db/migrations/2026-10-package-track-request.sql has run. */
  packageChoiceSupported: boolean;
}

export function trackStateOf(row: {
  package_model_enabled?: unknown;
  package_track_approved?: unknown;
  private_track_approved?: unknown;
  requested_package_ids?: unknown;
  approved_package_ids?: unknown;
}): TrackState {
  const packageRequested = Boolean(row.package_model_enabled);
  const packageApproved = Boolean(row.package_track_approved);
  // A row read before the column existed has no value; that means "approved".
  const privateApproved = row.private_track_approved !== false;
  return {
    packageRequested,
    packageApproved,
    privateApproved,
    onPackageTrack: packageRequested && packageApproved,
    onPrivateTrack: privateApproved,
    requestedPackageIds: idListOf(row.requested_package_ids),
    approvedPackageIds: idListOf(row.approved_package_ids),
    packageChoiceSupported: "requested_package_ids" in row,
  };
}

/** Every track fact about one therapist, or null for an unknown id. */
export async function fetchTrackState(practitionerId: string): Promise<TrackState | null> {
  const { data } = await createAdminClient()
    .from("practitioner_profiles")
    // `*` so this keeps working on a database the tracks migration hasn't
    // reached yet (the columns then read as their defaults).
    .select("*")
    .eq("id", practitionerId)
    .maybeSingle();
  return data ? trackStateOf(data) : null;
}

/** The track a booking runs on: paid from a package, or paid for directly. */
export function trackForBooking(patientPackageId?: string | null): Track {
  return patientPackageId ? "package" : "private";
}

/**
 * Whether a therapist may take a booking on a track. The booking flow asks
 * with 'package' for a session paid from a package and 'private' for one the
 * patient pays for directly (see `trackForBooking`).
 */
export async function isPractitionerOnTrack(practitionerId: string, track: Track): Promise<boolean> {
  const state = await fetchTrackState(practitionerId);
  if (!state) return false;
  return track === "package" ? state.onPackageTrack : state.onPrivateTrack;
}
