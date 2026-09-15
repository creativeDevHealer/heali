import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { releaseOrphanedEmail, UNIQUE_VIOLATION } from "@/lib/auth/orphaned-email";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");

  // Google (via Supabase) sends an error instead of a code when the user
  // cancels or the provider refuses; log it so a failed sign-in is traceable.
  const providerError = searchParams.get("error_description") ?? searchParams.get("error");
  if (!code && providerError) {
    console.error("[auth/callback] provider returned an error:", providerError);
  }

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      // Most often the one-time code verifier cookie is missing — the sign-in
      // started on a different address than the one it came back to.
      console.error("[auth/callback] code exchange failed:", error.message);
    }

    if (!error) {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user) {
        const { data: profile } = await supabase
          .from("users")
          .select("id, role, onboarding_completed")
          .eq("id", user.id)
          .single();

        if (!profile) {
          // New OAuth user — create patient by default. Insert via the
          // service-role client: the public users INSERT policy is intentionally
          // omitted so a user can't self-assign role at signup.
          //
          // Marked onboarded straight away. /welcome is shown once, right
          // here; leaving the flag false sent every later login back to it,
          // since nothing on that screen ever set it (the "re-fill loop").
          const admin = createAdminClient();
          const row = {
            id: user.id,
            email: user.email!,
            full_name:
              user.user_metadata?.full_name ?? user.email?.split("@")[0] ?? "",
            role: "patient",
            onboarding_completed: true,
          };
          let { error: insertError } = await admin.from("users").insert(row);

          // The address is still held by the row of a login deleted earlier:
          // free it and try once more, or this person can never get a row.
          if (insertError?.code === UNIQUE_VIOLATION && user.email) {
            if (await releaseOrphanedEmail(user.email, user.id)) {
              ({ error: insertError } = await admin.from("users").insert(row));
            }
          }

          if (insertError) {
            // Without a row the account has no role, and every public page
            // would treat it as a guest — say so rather than carry on.
            console.error("[auth/callback] creating the user row failed:", insertError.message);
            await supabase.auth.signOut();
            return NextResponse.redirect(`${origin}/login?error=auth`);
          }
          return NextResponse.redirect(`${origin}/welcome`);
        }

        // Redirect based on role and onboarding status
        if (profile.role === "admin") {
          return NextResponse.redirect(`${origin}/admin`);
        }
        if (profile.role === "practitioner") {
          if (!profile.onboarding_completed) {
            return NextResponse.redirect(`${origin}/practitioner-onboarding`);
          }
          return NextResponse.redirect(`${origin}/dashboard`);
        }
        if (profile.role === "patient") {
          if (!profile.onboarding_completed) {
            return NextResponse.redirect(`${origin}/welcome`);
          }
          return NextResponse.redirect(`${origin}/`);
        }
      }

      return NextResponse.redirect(`${origin}/`);
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth`);
}
