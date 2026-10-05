"use server";

import { createClient } from "@/lib/supabase/server";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import { practitionerCardsByIds } from "@/lib/search/cards";
import type { PractitionerCardData } from "@/components/shared/practitioner-card";

interface ActionResult {
  success: boolean;
  error?: string;
  isFavorite?: boolean;
  /**
   * Why it was refused, for the heart to act on (client notes 2026-10-04 §5):
   * signed out → log in and come back; any account but a patient → a notice.
   */
  code?: "unauthenticated" | "not_patient";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Save or unsave one therapist — PRD §8.2.
 *
 * Takes the state the patient wants rather than toggling. The heart flips
 * before this runs (optimistic update, lib/mutations/use-favorites.ts), so two
 * quick taps would otherwise race each other into the opposite of what the
 * screen shows; setting the same state twice is harmless.
 */
export async function setFavorite(
  practitionerId: string,
  favorite: boolean
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return { success: false, code: "unauthenticated", error: t("notSignedIn") };
  if (!UUID.test(practitionerId)) return { success: false, error: t("practitionerNotFound") };

  // Favorites are the patient's list; a therapist or admin account has no
  // favorites page to find them on again.
  const { data: account } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (account?.role !== "patient") {
    return {
      success: false,
      code: "not_patient",
      error: (await getTranslations("discoveryPlus"))("favoritesPatientsOnly"),
    };
  }

  if (!favorite) {
    const { error } = await supabase
      .from("favorites")
      .delete()
      .eq("patient_id", user.id)
      .eq("practitioner_id", practitionerId);
    if (error) return { success: false, error: t("favoriteRemoveFailed") };
    return { success: true, isFavorite: false };
  }

  // Only a profile the patient could actually open can be saved.
  const { data: practitioner } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("id", practitionerId)
    .eq("verification_status", "approved")
    .eq("is_publicly_visible", true)
    .maybeSingle();
  if (!practitioner) return { success: false, error: t("practitionerNotFound") };

  const { error } = await supabase
    .from("favorites")
    .insert({ patient_id: user.id, practitioner_id: practitionerId });
  // 23505 — already saved (from another tab, or a double tap): that is the
  // state the patient asked for.
  if (error && error.code !== "23505") return { success: false, error: t("favoriteAddFailed") };
  return { success: true, isFavorite: true };
}

/** The signed-in patient's saved therapist ids — drives every heart on the site. */
export async function fetchFavoriteIds(): Promise<string[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) return [];

  const { data } = await supabase
    .from("favorites")
    .select("practitioner_id")
    .eq("patient_id", user.id);

  return (data ?? []).map((f: { practitioner_id: string }) => f.practitioner_id);
}

/**
 * The favorites page — most recently saved first. Only approved, publicly
 * visible therapists: one unpublished since it was saved drops out of the list
 * rather than linking to a profile that no longer opens.
 */
export async function fetchFavoritePractitioners(): Promise<PractitionerCardData[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) return [];

  const { data: favs } = await supabase
    .from("favorites")
    .select("practitioner_id")
    .eq("patient_id", user.id)
    .order("created_at", { ascending: false });

  const ids = (favs ?? []).map((f: { practitioner_id: string }) => f.practitioner_id);
  return practitionerCardsByIds(ids, (await getLocale()) as Locale, { isFavorite: true });
}
