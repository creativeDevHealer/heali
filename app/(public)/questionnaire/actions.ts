"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";

interface ActionResult {
  success: boolean;
  error?: string;
}

/**
 * Persist the patient's questionnaire answers.
 *
 * `savePersonalDetails` and `saveProfilePhoto` used to live here. Both are gone
 * with the screens that called them (#13): personal details are now captured on
 * the registration form, and the profile photo is uploaded from the personal
 * area via /api/upload-avatar.
 */
export async function saveQuestionnaireResponses(
  responses: Record<string, string>
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // The assistant is open to guests. There is no profile to save a guest's
  // answers to, and nothing is lost: the match itself runs off the URL.
  if (!user) {
    return { success: true };
  }

  const { error } = await supabase
    .from("patient_profiles")
    .upsert(
      { user_id: user.id, questionnaire_responses: responses },
      { onConflict: "user_id" }
    );

  if (error) {
    return { success: false, error: t("questionnaireSaveFailed") };
  }

  return { success: true };
}

/**
 * Mark the account fully set up.
 *
 * Registration already sets this (#12), so for a patient who signed up after
 * that change this is a no-op. It stays for accounts created before it.
 *
 * A Google sign-up is NOT finished here: it has no consent or personal details
 * until /complete-profile records them (PRD §5.2, §6.1), and that step is what
 * marks it done. So the flag is only set for an account whose consent is on
 * record — through the service role, because signed-in users can no longer
 * write it themselves (db/migrations/2026-10-security.sql).
 */
export async function completeOnboarding(): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: t("notSignedIn") };
  }

  const { error } = await createAdminClient()
    .from("users")
    .update({ onboarding_completed: true })
    .eq("id", user.id)
    .not("terms_accepted_at", "is", null);

  if (error) {
    return { success: false, error: (await getTranslations("actionErrors"))("registrationCompleteFailed") };
  }

  return { success: true };
}
