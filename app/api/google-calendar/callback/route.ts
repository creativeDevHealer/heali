import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  exchangeCodeForTokens,
  fetchAccountEmail,
  isGoogleCalendarEnabled,
  OAUTH_STATE_COOKIE,
} from "@/lib/google/calendar";
import { syncPractitionerCalendar } from "@/lib/google/sync";

/**
 * Where Google returns the therapist after consent — therapist note #35.
 *
 * Stores the tokens, then runs a first sync immediately so the therapist sees
 * their calendar reflected the moment they land back on the availability page
 * rather than waiting for the next scheduled run.
 *
 * Every exit is a redirect back to /availability with a `calendar=` reason the
 * page turns into a toast; nothing here renders.
 */
export async function GET(request: Request) {
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const back = (reason: string) =>
    NextResponse.redirect(`${origin.replace(/\/$/, "")}/availability?calendar=${reason}`);

  if (!isGoogleCalendarEnabled()) return back("unavailable");

  const url = new URL(request.url);
  // The therapist pressing "cancel" on the consent screen is a normal outcome.
  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    if (oauthError === "access_denied") return back("denied");
    if (oauthError === "admin_policy_enforced" || oauthError === "org_internal") return back("blocked");
    return back("failed");
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return back("failed");

  const cookieStore = await cookies();
  const expectedState = cookieStore.get(OAUTH_STATE_COOKIE)?.value;
  // A missing or mismatched nonce means this callback did not originate from
  // a link this browser started. Refuse it.
  if (!expectedState || expectedState !== state) return back("failed");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return back("signin");

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!profile) return back("not_practitioner");

  const tokens = await exchangeCodeForTokens(code);
  if (!tokens) return back("failed");

  const admin = createAdminClient();
  const { data: previous } = await admin.from("practitioner_calendar_connections")
    .select("refresh_token").eq("practitioner_id", profile.id).maybeSingle();
  const refreshToken = tokens.refreshToken ?? previous?.refresh_token;
  if (!refreshToken) return back("failed");

  const accountEmail = await fetchAccountEmail(tokens.accessToken);

  const { error } = await admin.from("practitioner_calendar_connections").upsert(
    {
      practitioner_id: profile.id,
      provider: "google",
      account_email: accountEmail,
      access_token: tokens.accessToken,
      refresh_token: refreshToken,
      access_token_expires_at: tokens.expiresAt.toISOString(),
      sync_enabled: true,
      last_error: null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "practitioner_id" }
  );

  if (error) {
    console.error("[google-calendar] saving connection failed:", error);
    return back("failed");
  }

  // First sync inline. It is one freeBusy call, and having the busy times
  // already there is the difference between the feature looking done and
  // looking broken.
  await syncPractitionerCalendar(profile.id);

  const response = back("connected");
  response.cookies.delete(OAUTH_STATE_COOKIE);
  return response;
}
