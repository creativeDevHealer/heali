import { PublicHeader } from "@/components/shared/public-header";
import { PatientHeader } from "@/components/patient/patient-header";
import { PractitionerHeader } from "@/components/practitioner/practitioner-header";
import { AdminHeader } from "@/components/admin/admin-header";
import { createClient } from "@/lib/supabase/server";

/**
 * The header for a page anyone can open — the visitor's own when signed in,
 * the marketing login/register header for guests.
 *
 * Moved out of the (public) layout so the business landing page uses it too
 * (client notes 2026-10-04): /business rendered the guest header for everyone,
 * so a signed-in patient who clicked "הטבות לעובדים" saw "התחברות / הרשמה" and
 * read it as having been logged out — the session itself was never touched.
 */
export async function SiteHeader() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return <PublicHeader />;

    const { data: userData } = await supabase
      .from("users")
      .select("full_name, role, profile_photo_url")
      .eq("id", user.id)
      .single();

    const name = userData?.full_name ?? "";

    if (userData?.role === "patient") {
      const { data: profile } = await supabase
        .from("patient_profiles")
        .select("profile_photo_url")
        .eq("user_id", user.id)
        .single();
      return <PatientHeader userName={name} userAvatarUrl={profile?.profile_photo_url ?? ""} userId={user.id} />;
    }

    if (userData?.role === "practitioner") {
      const { data: profile } = await supabase
        .from("practitioner_profiles")
        .select("profile_photo_url")
        .eq("user_id", user.id)
        .single();
      return <PractitionerHeader userName={name} userAvatarUrl={profile?.profile_photo_url ?? ""} userId={user.id} />;
    }

    if (userData?.role === "admin") {
      return <AdminHeader userName={name} userAvatarUrl={userData?.profile_photo_url ?? ""} userId={user.id} />;
    }

    return <PublicHeader />;
  } catch {
    // Never block public pages on an auth hiccup.
    return <PublicHeader />;
  }
}
