import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { OnboardingWizard } from "./onboarding-wizard";

/**
 * PRD §7.3 — after approval the profile is locked: the price changes through
 * treatment-type approval on the profile page, and everything else is a
 * request to admin. The wizard writes bio and languages straight onto the live
 * profile, so an approved therapist who opens it (a bookmark, the back button)
 * is sent to the profile instead. The server actions refuse the same writes on
 * their own, so this is the friendly half of the lock, not the only half.
 *
 * Checked on the server, before anything renders, so the wizard never flashes.
 * /practitioner-onboarding/approved and /pending are separate routes and stay
 * reachable.
 */
export default async function PractitionerOnboardingPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const { data: profile } = await supabase
      .from("practitioner_profiles")
      .select("verification_status")
      .eq("user_id", user.id)
      .maybeSingle();
    if (profile?.verification_status === "approved") redirect("/profile");
  }

  return <OnboardingWizard />;
}
