"use server";

import { cookies } from "next/headers";
import { LOCALE_COOKIE, LOCALES, type Locale } from "@/i18n/request";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Persist the language choice — patient note P3 / therapist note T1.
 *
 * A cookie rather than a URL segment: every link in the app is hardcoded
 * without a locale prefix, and the note asks for the choice to be "saved and
 * applied across the entire interface" — which is exactly cookie behaviour.
 *
 * The choice is ALSO written to `users.locale` when someone is signed in. The
 * cookie can only serve things rendered in a request; an email sent later by a
 * scheduled job has no request to read it from, so the preference has to
 * survive on the person.
 */
export async function setLocale(locale: string): Promise<{ success: boolean }> {
  if (!(LOCALES as readonly string[]).includes(locale)) return { success: false };

  const store = await cookies();
  store.set(LOCALE_COOKIE, locale as Locale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    // Best-effort: a failure here costs the user localised email, not the
    // language switch they just asked for, so it must not fail the action.
    const { error } = await createAdminClient()
      .from("users")
      .update({ locale })
      .eq("id", user.id);
    if (error) console.error("[setLocale] persisting users.locale failed:", error);
  }

  return { success: true };
}
