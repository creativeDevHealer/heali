import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveCity } from "@/lib/constants/israel-cities";
import { safeReturnPath } from "@/lib/auth/return-path";
import { CompleteProfileForm, type CompleteProfileDefaults } from "./complete-profile-form";

const GENDERS = ["male", "female", "other"] as const;

/** A same-origin path to continue to afterwards — never this page itself. */
function safeNext(raw: string | undefined): string | null {
  const path = safeReturnPath(raw);
  if (!path || path === "/complete-profile" || path.startsWith("/complete-profile?")) return null;
  return path;
}

/**
 * Finishing a Google sign-up — PRD §5.2 (consent) and §6.1 (personal details).
 *
 * Middleware sends a patient account here while `onboarding_completed` is
 * false, which only a Google sign-up now is: the email form asks all of this
 * before the account exists. Read here to prefill what the account already
 * holds; the form itself is a client component.
 */
export default async function CompleteProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const next = safeNext((await searchParams).next);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: account }, { data: profile }] = await Promise.all([
    supabase.from("users").select("role, onboarding_completed").eq("id", user.id).maybeSingle(),
    supabase
      .from("patient_profiles")
      .select("date_of_birth, gender, city, phone")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  if (!account || account.role !== "patient") redirect("/");
  if (account.onboarding_completed) redirect(next ?? "/home");

  const gender = GENDERS.find((g) => g === profile?.gender) ?? "";
  const city = (profile?.city as string | null) ?? "";
  const defaults: CompleteProfileDefaults = {
    dateOfBirth: (profile?.date_of_birth as string | null) ?? "",
    gender,
    // Only a listed city is kept — in the list’s spelling, so an older
    // spelling ("תל אביב - יפו") still counts; anything else is picked again.
    city: city ? resolveCity(city) ?? "" : "",
    phone: (profile?.phone as string | null) ?? "",
  };

  return <CompleteProfileForm defaults={defaults} next={next} />;
}
