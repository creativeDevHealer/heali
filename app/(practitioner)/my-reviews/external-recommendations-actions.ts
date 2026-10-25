"use server";

import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingTableError } from "@/lib/supabase/schema-errors";
import type { ExternalRecommendation } from "@/lib/external-recommendations/constants";
import {
  EXTERNAL_RECOMMENDATIONS_BUCKET,
  EXTERNAL_RECOMMENDATIONS_TABLE,
  toExternalRecommendations,
  type ExternalRecommendationRow,
} from "@/lib/external-recommendations/server";

export interface MyExternalRecommendations {
  /** False until the migration has run — the page then hides the section. */
  available: boolean;
  items: ExternalRecommendation[];
}

/** The signed-in therapist's practitioner_profiles.id, or null. */
async function myPractitionerId(): Promise<string | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile } = await createAdminClient()
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  return (profile?.id as string | undefined) ?? null;
}

/**
 * Every screenshot the therapist uploaded, whatever its status, newest first —
 * client notes 2026-10-25. Unlike Heali reviews, the therapist sees pending and
 * rejected ones too: they're the therapist's own uploads, and a rejected one
 * has to be visible to be deleted and replaced.
 */
export async function fetchMyExternalRecommendations(): Promise<MyExternalRecommendations> {
  const practitionerId = await myPractitionerId();
  if (!practitionerId) return { available: false, items: [] };

  const { data, error } = await createAdminClient()
    .from(EXTERNAL_RECOMMENDATIONS_TABLE)
    .select("id, practitioner_id, image_path, status, created_at")
    .eq("practitioner_id", practitionerId)
    .order("created_at", { ascending: false });
  if (error) {
    if (isMissingTableError(error)) return { available: false, items: [] };
    throw new Error(error.message);
  }
  return {
    available: true,
    items: await toExternalRecommendations((data ?? []) as ExternalRecommendationRow[]),
  };
}

/**
 * Deletes one of the therapist's own screenshots — row and file. Approved ones
 * may be deleted too; that takes them off the profile.
 */
export async function deleteMyExternalRecommendation(
  id: string
): Promise<{ success: boolean; error?: string }> {
  const tRec = await getTranslations("practitioner.externalRecommendations");
  const practitionerId = await myPractitionerId();
  if (!practitionerId) {
    return { success: false, error: (await getTranslations("actionErrors"))("notSignedIn") };
  }

  const admin = createAdminClient();
  // Scoped to the caller's own rows: an id from someone else matches nothing.
  const { data, error } = await admin
    .from(EXTERNAL_RECOMMENDATIONS_TABLE)
    .delete()
    .eq("id", id)
    .eq("practitioner_id", practitionerId)
    .select("image_path");
  if (error || !data || data.length === 0) {
    if (error) console.error("[deleteMyExternalRecommendation] failed:", error);
    return { success: false, error: tRec("deleteFailed") };
  }

  // Best effort: the row is gone, so nothing displays the file any more.
  const { error: removeError } = await admin.storage
    .from(EXTERNAL_RECOMMENDATIONS_BUCKET)
    .remove(data.map((r: { image_path: string }) => r.image_path));
  if (removeError) console.error("[deleteMyExternalRecommendation] file remove failed:", removeError);

  return { success: true };
}
