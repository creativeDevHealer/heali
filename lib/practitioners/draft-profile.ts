import type { createAdminClient } from "@/lib/supabase/admin";
import { saveClinicLocations } from "@/lib/maps/clinic-locations";

/** lat/lng are present when the address was picked from Google Places. */
export type DraftClinicAddress = { city: string; street: string; lat?: number; lng?: number };

export interface DraftPractitionerDetails {
  phone: string;
  clinicAddresses: DraftClinicAddress[];
  homeVisits: boolean;
  gender: string;
}

/** The distinct clinic cities, in the order they were entered. */
export function clinicCities(clinicAddresses: DraftClinicAddress[]): string[] {
  return Array.from(new Set(clinicAddresses.map((a) => a.city).filter(Boolean)));
}

/**
 * Create the draft practitioner profile the onboarding wizard continues from.
 *
 * Shared by a brand-new therapist sign-up and by a signed-in patient joining
 * as a therapist with the same account (client notes 2026-10-25), so both start
 * the wizard from exactly the same row. Cities must already be validated
 * against the fixed list by the caller.
 *
 * Returns the insert error, if any — a 23505 means the account already has a
 * profile (a double submit), which the caller can treat as done.
 */
export async function createDraftPractitionerProfile(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  details: DraftPractitionerDetails
): Promise<{ error: { message: string; code?: string } | null }> {
  const cities = clinicCities(details.clinicAddresses);
  // #7 — street is optional, so a city-only clinic still gets stored. Only the
  // city decides whether the row is real.
  const formattedAddresses = details.clinicAddresses
    .filter((a) => a.city)
    .map((a) => (a.street ? `${a.city} - ${a.street}` : a.city));

  const { error: profileError } = await admin.from("practitioner_profiles").insert({
    user_id: userId,
    phone: details.phone,
    city: cities[0] ?? "",
    clinic_cities: cities,
    clinic_addresses: formattedAddresses,
    home_visits: details.homeVisits,
    verification_status: "draft",
  });
  if (profileError) return { error: profileError };

  // Discovery's gender filter and PRD §8.1 matching read the profile, not
  // the auth metadata. A separate write so a database the 2026-10 discovery
  // migration hasn't reached yet (no column) can't fail the sign-up; that
  // migration backfills from the metadata anyway.
  if (details.gender === "male" || details.gender === "female" || details.gender === "other") {
    const { error: genderError } = await admin
      .from("practitioner_profiles")
      .update({ gender: details.gender })
      .eq("user_id", userId);
    if (genderError) console.error("[createDraftPractitionerProfile] gender not saved:", genderError.message);
  }

  // QA 2026-09-28 §4 — keep the Places coordinates so the clinics can be
  // pinned on the discovery map. Best-effort; never fails the sign-up.
  await saveClinicLocations(userId, details.clinicAddresses);

  return { error: null };
}
