"use server";

import { createClient } from "@/lib/supabase/server";
import { getTranslations } from "next-intl/server";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface PatientProfileUpdate {
  fullName: string;
  phone: string;
  city: string;
  gender: "male" | "female" | "other" | "";
}

/**
 * Update the patient's own details — patient notes #48.
 *
 * Before this, the personal area rendered name and email as read-only text and
 * the "save" button did nothing; city, phone and gender weren't there at all.
 *
 * Email is intentionally not editable: it's the Supabase auth identity, so
 * changing it needs a re-verification flow rather than a profile write.
 */
export async function updatePatientProfile(
  values: PatientProfileUpdate
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const fullName = values.fullName.trim();
  if (fullName.length < 2) return { success: false, error: t("fullNameRequired") };
  if (fullName.length > 80) return { success: false, error: t("nameTooLong") };

  const phone = values.phone.trim();
  if (phone && (phone.length < 9 || phone.length > 20)) {
    return { success: false, error: t("invalidPhone") };
  }

  const city = values.city.trim();
  if (city.length > 80) return { success: false, error: t("cityNameTooLong") };

  const { error: userError } = await supabase
    .from("users")
    .update({ full_name: fullName, updated_at: new Date().toISOString() })
    .eq("id", user.id);
  if (userError) {
    console.error("[updatePatientProfile] users update failed:", userError);
    return { success: false, error: t("profileDetailsUpdateFailed") };
  }

  const { error: profileError } = await supabase.from("patient_profiles").upsert(
    {
      user_id: user.id,
      phone: phone || null,
      city: city || null,
      // The column is a pg enum, so an empty selection must be null, not "".
      gender: values.gender || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" }
  );
  if (profileError) {
    console.error("[updatePatientProfile] profile upsert failed:", profileError);
    return { success: false, error: t("profileUpdateFailed") };
  }

  return { success: true };
}
