import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEFAULT_LOCALE, LOCALES, type Locale } from "@/i18n/request";

// Re-exported so a template can take its locale type and its direction helper
// from one import rather than reaching into the i18n config.
export type { Locale };

/**
 * Which language to write an email in — patient note P3 / therapist note T1.
 *
 * The UI resolves language from a cookie, but email cannot: a reminder sent by
 * a scheduled job at 03:00, or a gift addressed to someone who has no account
 * yet, has no request to read a cookie from. So the recipient's own stored
 * preference is the source of truth, written whenever they use the language
 * toggle while signed in.
 *
 * Everything falls back to Hebrew, which is both the product default and the
 * right answer for a recipient we know nothing about.
 */

function normalise(value: unknown): Locale | null {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value)
    ? (value as Locale)
    : null;
}

/** The stored preference for a known user id. */
export async function localeForUser(userId: string | null | undefined): Promise<Locale> {
  if (!userId) return DEFAULT_LOCALE;
  const { data } = await createAdminClient()
    .from("users")
    .select("locale")
    .eq("id", userId)
    .maybeSingle();
  return normalise(data?.locale) ?? DEFAULT_LOCALE;
}

/**
 * The stored preference for an email address.
 *
 * Used where the recipient is identified by address rather than id — gift
 * claims and org invites both address people who may not have an account, and
 * those correctly fall back to Hebrew.
 */
export async function localeForEmail(email: string | null | undefined): Promise<Locale> {
  if (!email) return DEFAULT_LOCALE;
  // `ilike` rather than `eq`: addresses are case-insensitive, and a miss here is
  // silent — the recipient just gets Hebrew — so it must not depend on the
  // stored row happening to be lowercase.
  const { data } = await createAdminClient()
    .from("users")
    .select("locale")
    .ilike("email", email.trim())
    .maybeSingle();
  return normalise(data?.locale) ?? DEFAULT_LOCALE;
}

/**
 * Resolve preferences for many addresses in one round trip.
 *
 * The B2B gift send mails an entire roster at once; asking per recipient would
 * turn one send into N queries.
 */
export async function localesForEmails(
  emails: readonly string[]
): Promise<Map<string, Locale>> {
  const normalised = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  const result = new Map<string, Locale>();
  if (normalised.length === 0) return result;

  // `in` is exact, not case-insensitive — the one round trip is the whole point
  // of this function, and PostgREST has no case-insensitive set membership. The
  // migration that adds `users.locale` also lowercases every stored address, so
  // the comparison holds; anything that inserts a mixed-case address in future
  // would silently fall back to Hebrew here.
  const { data } = await createAdminClient()
    .from("users")
    .select("email, locale")
    .in("email", normalised);

  for (const row of data ?? []) {
    const locale = normalise(row.locale);
    if (locale) result.set((row.email as string).toLowerCase(), locale);
  }
  // Anyone absent simply isn't in the map; callers read through DEFAULT_LOCALE.
  return result;
}

/** Direction for the email's root element, so an English message isn't laid out RTL. */
export function emailDirection(locale: Locale): "rtl" | "ltr" {
  return locale === "en" ? "ltr" : "rtl";
}
