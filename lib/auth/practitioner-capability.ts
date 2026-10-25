import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A patient who also joined as a therapist — client notes 2026-10-25 ("allow
 * an existing client's email to register as a practitioner too").
 *
 * How the dual role is represented: `users.role` STAYS `'patient'`, and the
 * account's `practitioner_profiles` row is what makes it a therapist as well.
 * Switching the role to `'practitioner'` was the alternative, and it breaks the
 * patient half: every patient route is gated on the role in middleware, the
 * favourites, questionnaire-match, start-conversation and complete-profile
 * actions all refuse a non-patient, the patient lifecycle emails stop, the
 * admin patient list loses them, and an admin "delete therapist" would cascade
 * through the users row and take their bookings, wallet and packages with it.
 * The therapist half, by contrast, is already keyed on the profile row: every
 * practitioner action and RLS policy scopes by `practitioner_profiles.user_id`
 * and none of them reads the role. So only the few places that gate on the
 * role need to learn this capability — middleware (practitioner routes), the
 * article-image upload and conversation pairing — and no migration is needed.
 *
 * Kept free of server-only imports: the patient header (a client component)
 * uses `practitionerAreaHref` too.
 */

/** Where a signed-in patient turns into a therapist with the same account. */
export const BECOME_PRACTITIONER_PATH = "/become-practitioner";

/** Their practitioner profile, when the account has one. */
export interface PractitionerCapability {
  verificationStatus: string;
}

/**
 * The account's practitioner profile, or null when it has none. Reads through
 * the caller's own client — RLS lets every user read their own profile row.
 * Throws nothing: a failed read is "no capability", which only narrows access.
 */
export async function getPractitionerCapability(
  supabase: Pick<SupabaseClient, "from">,
  userId: string
): Promise<PractitionerCapability | null> {
  try {
    const { data, error } = await supabase
      .from("practitioner_profiles")
      .select("verification_status")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return null;
    return { verificationStatus: (data.verification_status as string | null) ?? "draft" };
  } catch {
    return null;
  }
}

/**
 * A profile still in `draft` hasn't been submitted yet — the equivalent of a
 * `'practitioner'` account with `onboarding_completed = false`. (A dual-role
 * account can't use that flag: it already means "patient registration done".)
 */
export function isPractitionerOnboardingOpen(status: string | null | undefined): boolean {
  return !status || status === "draft";
}

/** The therapist home for a dual-role account: the wizard until submitted, then My Clinic. */
export function practitionerAreaHref(status: string | null | undefined): string {
  return isPractitionerOnboardingOpen(status) ? "/practitioner-onboarding" : "/dashboard";
}
