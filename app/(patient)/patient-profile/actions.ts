"use server";

import { createClient } from "@/lib/supabase/server";
import { getTranslations } from "next-intl/server";
import { resolveCity } from "@/lib/constants/israel-cities";
import { changeOwnPassword } from "@/lib/auth/password-change";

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

  // QA 2026-09-08 / PRD §6.2 — a city from the fixed list, spelt as the list
  // spells it, so matching and the area filter can find it. Empty clears it.
  const typedCity = values.city.trim();
  if (typedCity.length > 80) return { success: false, error: t("cityNameTooLong") };
  const city = typedCity ? resolveCity(typedCity) : "";
  if (city === null) {
    const tValidation = await getTranslations("validation");
    return { success: false, error: tValidation("selectCityFromList") };
  }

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

/**
 * Change the patient's password — PRD §12.1.
 *
 * The form always asked for the current password and then ignored it, updating
 * straight from the browser session. Now the current password is verified on
 * the server, rate-limited per account, before anything changes
 * (lib/auth/password-change.ts).
 */
export async function changePatientPassword(
  currentPassword: string,
  newPassword: string
): Promise<ActionResult> {
  return changeOwnPassword(currentPassword, newPassword);
}
