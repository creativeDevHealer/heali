import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  BECOME_PRACTITIONER_PATH,
  getPractitionerCapability,
  practitionerAreaHref,
} from "@/lib/auth/practitioner-capability";
import { BecomePractitionerForm } from "./become-practitioner-form";

/**
 * "Join the Heali therapists" for someone who is already signed in as a patient
 * — client notes 2026-10-25: there was no way in once logged in, and the
 * therapist registration form refused their email as already registered.
 *
 * Same account, same login: their name, email and phone come from it, and only
 * the therapist-specific fields are asked before the ordinary onboarding
 * wizard. Reached from the patient header, the footer (through /for-therapists)
 * and from the therapist registration form, whose "log in and continue" lands
 * here after login. Middleware sends a signed-out visitor to log in first.
 */
export default async function BecomePractitionerPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(BECOME_PRACTITIONER_PATH)}`);

  const [{ data: account }, { data: patient }, capability] = await Promise.all([
    supabase
      .from("users")
      .select("role, full_name, email, onboarding_completed")
      .eq("id", user.id)
      .maybeSingle(),
    supabase.from("patient_profiles").select("phone, gender").eq("user_id", user.id).maybeSingle(),
    getPractitionerCapability(supabase, user.id),
  ]);

  if (!account) redirect("/");
  // Someone who is already a therapist (or an admin) has nothing to join —
  // the same "log in and continue" link can bring them here.
  if (account.role === "admin") redirect("/admin");
  if (account.role === "practitioner") {
    redirect(account.onboarding_completed ? "/dashboard" : "/practitioner-onboarding");
  }
  // Joined already: straight back to the wizard, or to My Clinic once submitted.
  if (capability) redirect(practitionerAreaHref(capability.verificationStatus));

  const gender = patient?.gender === "male" || patient?.gender === "female" ? patient.gender : undefined;

  return (
    <BecomePractitionerForm
      fullName={(account.full_name as string | null) ?? ""}
      email={(account.email as string | null) ?? user.email ?? ""}
      phone={(patient?.phone as string | null) ?? ""}
      gender={gender}
    />
  );
}
