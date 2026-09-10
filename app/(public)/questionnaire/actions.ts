"use server";

import { createClient } from "@/lib/supabase/server";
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
 * that change this is a no-op. It stays for accounts created before it — and
 * for OAuth signups, which skip the registration form entirely.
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

  const { error } = await supabase
    .from("users")
    .update({ onboarding_completed: true })
    .eq("id", user.id);

  if (error) {
    return { success: false, error: (await getTranslations("actionErrors"))("registrationCompleteFailed") };
  }

  return { success: true };
}
