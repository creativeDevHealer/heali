import { PatientHeader } from "@/components/patient/patient-header";
import { PublicFooter } from "@/components/shared/public-footer";
import { createClient } from "@/lib/supabase/server";
import { getPractitionerCapability } from "@/lib/auth/practitioner-capability";

export default async function PatientLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let userName = "";
  let userAvatarUrl = "";
  let userId = "";
  let practitionerStatus: string | null = null;

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (user) {
      userId = user.id;
      const { data: userData } = await supabase
        .from("users")
        .select("full_name")
        .eq("id", user.id)
        .single();

      // The practitioner profile, if they joined as a therapist too — the
      // header offers joining or the way into that area (client notes
      // 2026-10-25).
      const [{ data: profile }, capability] = await Promise.all([
        supabase.from("patient_profiles").select("profile_photo_url").eq("user_id", user.id).single(),
        getPractitionerCapability(supabase, user.id),
      ]);

      userName = userData?.full_name ?? "";
      userAvatarUrl = profile?.profile_photo_url ?? "";
      practitionerStatus = capability?.verificationStatus ?? null;
    }
  } catch {
    // Silently fail — header shows fallback
  }

  return (
    <>
      <PatientHeader
        userName={userName}
        userAvatarUrl={userAvatarUrl}
        userId={userId}
        practitionerStatus={practitionerStatus}
      />
      <main>{children}</main>
      <PublicFooter />
    </>
  );
}
