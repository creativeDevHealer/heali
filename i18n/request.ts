import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

/**
 * Locale resolution — patient note P3 / therapist note T1.
 *
 * The site is Hebrew-first and stays that way by default; English is opt-in and
 * remembered in a cookie so the choice survives navigation and reloads without
 * putting a locale segment in every URL (which would break every hardcoded
 * link in the app).
 */
export const LOCALES = ["he", "en"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "he";
export const LOCALE_COOKIE = "heali_locale";

/** Text direction per locale — Hebrew is RTL, English LTR. */
export function directionFor(locale: string): "rtl" | "ltr" {
  return locale === "en" ? "ltr" : "rtl";
}

export default getRequestConfig(async () => {
  const store = await cookies();
  const stored = store.get(LOCALE_COOKIE)?.value;
  const locale: Locale =
    stored && (LOCALES as readonly string[]).includes(stored)
      ? (stored as Locale)
      : DEFAULT_LOCALE;

  return {
    locale,
    messages: (await import(`../messages/${locale}.json`)).default,
  };
});
