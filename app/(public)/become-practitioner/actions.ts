"use server";

import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { isKnownCity } from "@/lib/constants/israel-cities";
import { syncLeadToCrm } from "@/lib/crm/gohighlevel";
import { practitionerAreaHref } from "@/lib/auth/practitioner-capability";
import {
  clinicCities,
  createDraftPractitionerProfile,
  type DraftClinicAddress,
} from "@/lib/practitioners/draft-profile";

export interface BecomePractitionerInput {
  phone: string;
  gender: string;
  clinicAddresses: DraftClinicAddress[];
  homeVisits: boolean;
}

interface BecomePractitionerResult {
  success: boolean;
  error?: string;
  /** Where to continue: the onboarding wizard, or their area if they already joined. */
  redirectTo?: string;
}

/**
 * A signed-in patient joins as a therapist with the same account — client
 * notes 2026-10-25.
 *
 * Only the practitioner profile is created; `users.role` stays `'patient'`
 * (see lib/auth/practitioner-capability.ts for why), so their bookings, wallet,
 * packages and favourites carry on exactly as before, and the profile row is
 * what opens the practitioner area to them. From here they continue in the
 * ordinary onboarding wizard, which works off that row like any therapist's.
 */
export async function becomePractitioner(
  input: BecomePractitionerInput
): Promise<BecomePractitionerResult> {
  const t = await getTranslations("actionErrors");
  const tValidation = await getTranslations("validation");
  const tBecome = await getTranslations("becomePractitioner");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const rl = await checkRateLimit({
    bucket: "become-practitioner",
    max: 5,
    windowSeconds: 300,
    identifier: user.id,
  });
  if (!rl.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const admin = createAdminClient();
  const { data: account } = await admin
    .from("users")
    .select("role, email, full_name, is_blocked, onboarding_completed")
    .eq("id", user.id)
    .maybeSingle();
  // Patients only: a therapist already has an area and an admin never becomes
  // one. An unfinished patient registration (no consent yet) finishes first —
  // middleware keeps them on /complete-profile until it has.
  if (!account || account.role !== "patient" || account.is_blocked || !account.onboarding_completed) {
    return { success: false, error: t("noPermission") };
  }

  // Joined already (a second tab, the back button): carry on where they are.
  const { data: existing } = await admin
    .from("practitioner_profiles")
    .select("verification_status")
    .eq("user_id", user.id)
    .maybeSingle();
  if (existing) {
    return { success: true, redirectTo: practitionerAreaHref(existing.verification_status as string) };
  }

  // The same checks the registration form makes, again here because the
  // action can be called directly.
  const phone = (input.phone ?? "").trim();
  if (phone.length < 9) return { success: false, error: tValidation("invalidPhone") };
  if (input.gender !== "male" && input.gender !== "female") {
    return { success: false, error: tValidation("selectGender") };
  }
  const clinicAddresses = (Array.isArray(input.clinicAddresses) ? input.clinicAddresses : [])
    .filter((a) => a && typeof a.city === "string" && a.city.trim())
    .map((a) => ({
      city: a.city.trim(),
      street: typeof a.street === "string" ? a.street.trim() : "",
      lat: typeof a.lat === "number" ? a.lat : undefined,
      lng: typeof a.lng === "number" ? a.lng : undefined,
    }));
  const cities = clinicCities(clinicAddresses);
  if (cities.some((city) => !isKnownCity(city))) {
    return { success: false, error: tValidation("selectCityFromList") };
  }
  const homeVisits = input.homeVisits === true;
  if (clinicAddresses.length === 0 && !homeVisits) {
    return { success: false, error: tValidation("clinicOrHomeVisits") };
  }

  const { error } = await createDraftPractitionerProfile(admin, user.id, {
    phone,
    clinicAddresses,
    homeVisits,
    gender: input.gender,
  });
  // 23505 — a double submit created the profile a moment ago. Nothing wrong.
  if (error && error.code !== "23505") {
    console.error("[becomePractitioner] profile insert failed:", error.message);
    return { success: false, error: tBecome("errors.createFailed") };
  }

  // Privacy Policy §12.2 — a new therapist goes to the CRM, the same event a
  // fresh therapist sign-up sends. Queued after the response; never affects
  // the join.
  syncLeadToCrm(
    "therapist_signup",
    {
      email: (account.email as string | null) ?? user.email ?? "",
      fullName: (account.full_name as string | null) ?? "",
      phone,
      city: cities[0] ?? null,
    },
    { gender: input.gender }
  );

  return { success: true, redirectTo: "/practitioner-onboarding" };
}
