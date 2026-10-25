import { PractitionerHeader } from "@/components/practitioner/practitioner-header";
import { createClient } from "@/lib/supabase/server";

export default async function PractitionerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let userName = "";
  let userAvatarUrl = "";
  let userId = "";
  // A patient who also joined as a therapist keeps role 'patient' (client
  // notes 2026-10-25; lib/auth/practitioner-capability.ts).
  let isAlsoPatient = false;

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (user) {
      userId = user.id;
      const { data: userData } = await supabase
        .from("users")
        .select("full_name, role")
        .eq("id", user.id)
        .single();
      isAlsoPatient = userData?.role === "patient";

      const { data: profile } = await supabase
        .from("practitioner_profiles")
        .select("profile_photo_url")
        .eq("user_id", user.id)
        .single();

      userName = userData?.full_name ?? "";
      userAvatarUrl = profile?.profile_photo_url ?? "";
    }
  } catch {
    // Silently fail — header will show fallback
  }

  return (
    <>
      <PractitionerHeader
        userName={userName}
        userAvatarUrl={userAvatarUrl}
        userId={userId}
        isAlsoPatient={isAlsoPatient}
      />
      <main>{children}</main>
    </>
  );
}
