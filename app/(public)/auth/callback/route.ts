import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { releaseOrphanedEmail, UNIQUE_VIOLATION } from "@/lib/auth/orphaned-email";
import { ORG_HOME, isOrgMember } from "@/lib/business/membership";
import { RETURN_PATH_COOKIE, readReturnPath } from "@/lib/auth/return-path";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

/**
 * The profile photo from the Google account, if there is one. Google hands
 * over a 96px thumbnail; the size suffix is raised so it stays sharp in the
 * profile box.
 */
function googlePhotoUrl(user: User): string | null {
  const signedInWithGoogle =
    user.app_metadata?.provider === "google" ||
    (Array.isArray(user.app_metadata?.providers) && user.app_metadata.providers.includes("google"));
  if (!signedInWithGoogle) return null;
  const raw = (user.user_metadata?.avatar_url ?? user.user_metadata?.picture) as unknown;
  if (typeof raw !== "string" || !raw.startsWith("https://")) return null;
  return raw.replace(/=s\d+(-c)?$/, "=s400-c");
}

/**
 * Gives a patient their Google photo when they have none of their own. Fills
 * an empty photo only — one they uploaded is never replaced — and a failure is
 * logged, never allowed to stop the sign-in.
 */
async function adoptGooglePhoto(userId: string, photoUrl: string): Promise<void> {
  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("patient_profiles")
    .select("id, profile_photo_url")
    .eq("user_id", userId)
    .maybeSingle();

  const { error } = !existing
    ? await admin.from("patient_profiles").insert({ user_id: userId, profile_photo_url: photoUrl })
    : !existing.profile_photo_url
      ? await admin
          .from("patient_profiles")
          .update({ profile_photo_url: photoUrl, updated_at: new Date().toISOString() })
          .eq("id", existing.id)
      : { error: null };
  if (error) console.error("[auth/callback] saving the Google photo failed:", error.message);
}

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
        const photoUrl = googlePhotoUrl(user);
        const { data: profileRow, error: profileReadError } = await supabase
          .from("users")
          .select("id, role, onboarding_completed")
          .eq("id", user.id)
          .maybeSingle();

        // QA 2026-09-28 — a Google sign-in started at a checkout gate goes
        // back to that checkout (lib/auth/return-path.ts), not the home page.
        // Patients only; same-origin paths only.
        const returnPath = readReturnPath((await cookies()).get(RETURN_PATH_COOKIE)?.value);
        const continueTo = (path: string) => {
          const res = NextResponse.redirect(`${origin}${path}`);
          res.cookies.delete(RETURN_PATH_COOKIE);
          return res;
        };

        // Registration isn't finished until /complete-profile has the consent
        // and personal details Google doesn't provide (PRD §5.2, §6.1). A
        // checkout the sign-in started from rides along and continues after.
        const completeProfilePath = returnPath
          ? `/complete-profile?next=${encodeURIComponent(returnPath)}`
          : "/complete-profile";

        // A failed read is not "no row". Treating it as a new account used to
        // re-insert an existing user, fail on the duplicate and sign them out.
        // Carry on signed in instead; middleware routes them by role on the
        // next request.
        if (profileReadError) {
          console.error("[auth/callback] reading the user row failed:", profileReadError.message);
          return continueTo(returnPath ?? "/");
        }

        let profile = profileRow;
        if (!profile) {
          // New OAuth user — create patient by default. Insert via the
          // service-role client: the public users INSERT policy is intentionally
          // omitted so a user can't self-assign role at signup.
          //
          // Not onboarded yet, and no terms_accepted_at: nothing was agreed to
          // on Heali's side of the Google button. /complete-profile asks for
          // consent and the registration details, records them and marks the
          // account done — until then middleware keeps the patient there.
          const admin = createAdminClient();
          const row = {
            id: user.id,
            email: user.email!,
            full_name:
              user.user_metadata?.full_name ?? user.email?.split("@")[0] ?? "",
            role: "patient",
            onboarding_completed: false,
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
            // The row may exist after all — another request for the same
            // login created it in the meantime. Then there is nothing wrong.
            const { data: existing } = await admin
              .from("users")
              .select("id, role, onboarding_completed")
              .eq("id", user.id)
              .maybeSingle();
            if (!existing) {
              // Without a row the account has no role, and every public page
              // would treat it as a guest — say so rather than carry on.
              console.error("[auth/callback] creating the user row failed:", insertError.message);
              await supabase.auth.signOut();
              return NextResponse.redirect(`${origin}/login?error=auth`);
            }
            profile = existing;
          } else {
            // Their Google photo becomes their profile photo from the start.
            if (photoUrl) await adoptGooglePhoto(user.id, photoUrl);
            return continueTo(completeProfilePath);
          }
        }

        // A patient who never set a photo picks up their Google one. Only
        // patients: a therapist's public photo is a professional one that
        // admin approves, so it is never filled in from Google.
        if (profile.role === "patient" && photoUrl) {
          await adoptGooglePhoto(user.id, photoUrl);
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
            return continueTo(completeProfilePath);
          }
          if (returnPath) return continueTo(returnPath);
          // An organisation's account lands on its employee management page.
          if (await isOrgMember(user.id)) {
            return NextResponse.redirect(`${origin}${ORG_HOME}`);
          }
          return NextResponse.redirect(`${origin}/`);
        }
      }

      return NextResponse.redirect(`${origin}/`);
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth`);
}
