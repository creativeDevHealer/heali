import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const token_hash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  if (token_hash && type) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ token_hash, type });

    if (!error) {
      // A link that says where it leads (the password-reset email does) goes
      // there; a recovery link without one still has to reach the reset form,
      // not the user's home. Same-origin paths only.
      const rawNext = searchParams.get("next");
      const next =
        rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//")
          ? rawNext
          : type === "recovery"
            ? "/auth/reset-password"
            : null;
      if (next) return NextResponse.redirect(`${origin}${next}`);

      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user) {
        const { data: profile } = await supabase
          .from("users")
          .select("role, onboarding_completed")
          .eq("id", user.id)
          .single();

        if (profile?.role === "admin") {
          return NextResponse.redirect(`${origin}/admin`);
        }
        if (profile?.role === "practitioner") {
          if (!profile.onboarding_completed) {
            return NextResponse.redirect(`${origin}/practitioner-onboarding`);
          }
          return NextResponse.redirect(`${origin}/dashboard`);
        }
        if (profile?.role === "patient") {
          // Registration unfinished (a Google sign-up without consent or
          // details yet) — /complete-profile, PRD §5.2, §6.1.
          if (!profile.onboarding_completed) {
            return NextResponse.redirect(`${origin}/complete-profile`);
          }
        }
      }

      return NextResponse.redirect(`${origin}/`);
    }
  }

  return NextResponse.redirect(`${origin}/login?error=invalid_link`);
}
