"use server";

import { getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";

interface ActionResult {
  success: boolean;
  error?: string;
}

/** Terms §11.1 — whether the venue is a spa, and its own terms in both languages. */
export interface PractitionerVenue {
  isSpa: boolean;
  spaTerms: string;
  spaTermsEn: string;
}

/** Long enough for a real terms page, short enough to keep the profile sane. */
const MAX_TERMS_LENGTH = 20000;

export async function fetchPractitionerVenue(practitionerId: string): Promise<PractitionerVenue> {
  await requireAdmin();
  const { data, error } = await createAdminClient()
    .from("practitioner_profiles")
    .select("is_spa, spa_terms, spa_terms_en")
    .eq("id", practitionerId)
    .maybeSingle();
  if (error) console.error("[fetchPractitionerVenue] read failed:", error);
  return {
    isSpa: Boolean(data?.is_spa),
    spaTerms: (data?.spa_terms as string | null) ?? "",
    spaTermsEn: (data?.spa_terms_en as string | null) ?? "",
  };
}

/**
 * Mark a therapist's venue as a spa and set its terms — Terms of Use §11.1.
 *
 * Admin-only and outside the approval queue, like the protected-space flag: it
 * is Heali's statement about the venue, not something the therapist edits. A
 * spa needs its Hebrew terms, because the patient has to accept them to book.
 */
export async function updatePractitionerVenue(
  practitionerId: string,
  venue: PractitionerVenue
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const tOptions = await getTranslations("bookingOptions");
  await requireAdmin();

  const spaTerms = venue.spaTerms.trim();
  const spaTermsEn = venue.spaTermsEn.trim();
  if (venue.isSpa && !spaTerms) {
    return { success: false, error: tOptions("adminSpaTermsRequired") };
  }
  if (spaTerms.length > MAX_TERMS_LENGTH || spaTermsEn.length > MAX_TERMS_LENGTH) {
    return {
      success: false,
      error: tOptions("adminSpaTermsTooLong", { max: MAX_TERMS_LENGTH }),
    };
  }

  // The terms are kept when the flag is switched off, so turning it back on
  // doesn't mean typing them again. They're only shown while is_spa is true.
  const { error } = await createAdminClient()
    .from("practitioner_profiles")
    .update({
      is_spa: venue.isSpa,
      spa_terms: spaTerms || null,
      spa_terms_en: spaTermsEn || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", practitionerId);
  if (error) {
    console.error("[updatePractitionerVenue] update failed:", error);
    return { success: false, error: t("practitionerUpdateFailed") };
  }
  return { success: true };
}
