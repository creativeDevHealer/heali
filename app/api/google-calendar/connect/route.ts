import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  buildConsentUrl,
  isGoogleCalendarEnabled,
  OAUTH_STATE_COOKIE,
} from "@/lib/google/calendar";

/**
 * Starts the Google Calendar link — therapist note #35.
 *
 * A GET so the availability page can link straight to it; the browser then
 * follows the redirect to Google's consent screen.
 *
 * The `state` is a random nonce that is also written to an httpOnly cookie.
 * The callback only proceeds when the two match, which is what stops a third
 * party from feeding a therapist a crafted callback URL and attaching their
 * own calendar to that therapist's account.
 */

export async function GET() {
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const back = (reason: string) =>
    NextResponse.redirect(`${origin.replace(/\/$/, "")}/availability?calendar=${reason}`);

  if (!isGoogleCalendarEnabled()) return back("unavailable");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return back("signin");

  // Only a therapist has availability to sync.
  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!profile) return back("not_practitioner");

  const state = crypto.randomUUID();
  const response = NextResponse.redirect(buildConsentUrl(state));
  response.cookies.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    // The consent screen is a single sitting; ten minutes is generous.
    maxAge: 600,
  });
  return response;
}
