import "server-only";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingTableError } from "@/lib/supabase/schema-errors";
import type { ExternalRecommendation, ExternalRecommendationStatus } from "./constants";

/**
 * Storage and reads for therapists' external recommendation screenshots —
 * client notes 2026-10-25. See db/migrations/2026-10-external-recommendations.sql.
 *
 * PRIVATE bucket: a screenshot of a Google or WhatsApp review usually shows the
 * reviewer's name and photo, and one waiting for approval (or rejected) must
 * not be reachable by URL. Every display site gets a short-lived signed URL;
 * only approved rows are ever signed for the public profile.
 */
export const EXTERNAL_RECOMMENDATIONS_BUCKET = "external-recommendations";
export const EXTERNAL_RECOMMENDATIONS_TABLE = "practitioner_external_recommendations";

/** Long enough for a profile visit; short enough that a copied link dies. */
const SIGNED_URL_TTL_SECONDS = 60 * 60;

/** "<owner-user-id>/<timestamp>.<ext>" — what the upload route writes. */
const PATH_PATTERN = /^[0-9a-f-]{36}\/[0-9]+\.(jpg|png|webp)$/i;

export type ExternalRecommendationRow = {
  id: string;
  practitioner_id: string;
  image_path: string;
  status: ExternalRecommendationStatus;
  created_at: string;
};

/** Signed URLs for many paths in one storage call; unsignable paths map to "". */
export async function signExternalRecommendationPaths(paths: string[]): Promise<Map<string, string>> {
  const valid = [...new Set(paths.filter((p) => PATH_PATTERN.test(p)))];
  const urls = new Map<string, string>();
  if (valid.length === 0) return urls;

  const { data, error } = await createAdminClient()
    .storage.from(EXTERNAL_RECOMMENDATIONS_BUCKET)
    .createSignedUrls(valid, SIGNED_URL_TTL_SECONDS);
  if (error) {
    console.error("[signExternalRecommendationPaths] sign failed:", error.message);
    return urls;
  }
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) urls.set(item.path, item.signedUrl);
  }
  return urls;
}

/** Rows → what the UI shows, with a signed URL each. */
export async function toExternalRecommendations(
  rows: ExternalRecommendationRow[]
): Promise<ExternalRecommendation[]> {
  const urls = await signExternalRecommendationPaths(rows.map((r) => r.image_path));
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    url: urls.get(r.image_path) ?? "",
    createdAt: r.created_at,
  }));
}

/**
 * A therapist's APPROVED screenshots, for the public profile. Read through the
 * request's own client, so RLS ("public reads approved only") is what decides.
 * Before the migration has run there is no table — the profile shows nothing.
 */
export async function fetchApprovedExternalRecommendations(
  practitionerId: string
): Promise<ExternalRecommendation[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from(EXTERNAL_RECOMMENDATIONS_TABLE)
    .select("id, practitioner_id, image_path, status, created_at")
    .eq("practitioner_id", practitionerId)
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) {
    if (!isMissingTableError(error)) {
      console.error("[fetchApprovedExternalRecommendations] failed:", error.message);
    }
    return [];
  }
  const items = await toExternalRecommendations((data ?? []) as ExternalRecommendationRow[]);
  // An image that couldn't be signed would only render as a broken tile.
  return items.filter((item) => item.url);
}
