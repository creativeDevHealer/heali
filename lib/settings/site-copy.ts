import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import type { Locale } from "@/i18n/request";
import { SITE_COPY_SLOTS, type SiteCopy, type SiteCopySetting } from "./site-copy-slots";

/**
 * Admin overrides for the homepage texts — the same pattern as the business
 * landing page's `landingCopy` (lib/settings/b2b.ts): stored in
 * `platform_settings` as JSON, and a slot that is missing or blank falls back
 * to the shipped message, so clearing a field restores the original.
 */

const KEY = "site_copy";
const VALID_KEYS = new Set<string>(SITE_COPY_SLOTS.map((s) => s.key));

export async function fetchSiteCopySettings(): Promise<SiteCopySetting[]> {
  const { data } = await createAdminClient()
    .from("platform_settings")
    .select("value")
    .eq("key", KEY)
    .maybeSingle();
  const rows = Array.isArray(data?.value) ? (data!.value as SiteCopySetting[]) : [];
  return rows.filter((r) => VALID_KEYS.has(r.key));
}

/** The overrides for one language, blank ones dropped. */
export async function fetchSiteCopy(locale: Locale): Promise<SiteCopy> {
  try {
    const rows = await fetchSiteCopySettings();
    const copy: SiteCopy = {};
    for (const row of rows) {
      // Each language overrides only its own text: an English visitor with no
      // English override sees the shipped English, never the Hebrew override.
      const text = locale === "en" ? row.valueEn : row.value;
      if (text?.trim()) copy[row.key] = text.trim();
    }
    return copy;
  } catch {
    // The homepage must render even if the settings table can't be read.
    return {};
  }
}

/** Callers are responsible for checking admin rights. */
export async function writeSiteCopy(rows: SiteCopySetting[]): Promise<boolean> {
  const cleaned = rows
    .filter((r) => VALID_KEYS.has(r.key))
    .map((r) => ({ key: r.key, value: r.value.trim(), valueEn: r.valueEn?.trim() || null }))
    .filter((r) => r.value || r.valueEn);
  const { error } = await createAdminClient()
    .from("platform_settings")
    .upsert({ key: KEY, value: cleaned, updated_at: new Date().toISOString() }, { onConflict: "key" });
  return !error;
}
