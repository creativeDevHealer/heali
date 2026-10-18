import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { emailDirection, type Locale } from "@/lib/email/locale";

export const MANAGED_LIFECYCLE_KINDS = [
  "lifecycle_welcome_followup",
  "lifecycle_first_treatment",
  "lifecycle_package_midpoint",
  "lifecycle_package_finished",
] as const;

export interface ManagedLifecycleCopy {
  kind: string;
  locale: Locale;
  subject: string;
  introduction: string;
}

const KEY = "managed_lifecycle_email_copy";

export async function fetchManagedLifecycleCopy(): Promise<ManagedLifecycleCopy[]> {
  const { data, error } = await createAdminClient().from("platform_settings")
    .select("value").eq("key", KEY).maybeSingle();
  if (error) throw new Error("Could not load email templates");
  return Array.isArray(data?.value) ? data.value as ManagedLifecycleCopy[] : [];
}

export async function saveManagedLifecycleCopy(rows: ManagedLifecycleCopy[]): Promise<boolean> {
  const allowed = new Set<string>(MANAGED_LIFECYCLE_KINDS);
  if (rows.some((row) => !allowed.has(row.kind) || !["he", "en"].includes(row.locale) ||
      row.subject.length > 160 || row.introduction.length > 2000)) return false;
  const cleaned = rows.map((row) => ({
    kind: row.kind,
    locale: row.locale,
    subject: row.subject.trim(),
    introduction: row.introduction.trim(),
  }));
  const { error } = await createAdminClient().from("platform_settings").upsert({
    key: KEY, value: cleaned, updated_at: new Date().toISOString(),
  }, { onConflict: "key" });
  return !error;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] ?? char);
}

export async function applyManagedLifecycleCopy(
  kind: string,
  locale: Locale,
  fallback: { subject: string; html: string; text: string }
): Promise<typeof fallback> {
  try {
    const row = (await fetchManagedLifecycleCopy()).find((item) => item.kind === kind && item.locale === locale);
    if (!row) return fallback;
    const introduction = row.introduction.trim();
    return {
      subject: row.subject.trim() || fallback.subject,
      html: introduction
        ? `<div dir="${emailDirection(locale)}" style="max-width:600px;margin:0 auto;font-family:Arial,sans-serif;line-height:1.5"><p>${escapeHtml(introduction).replace(/\n/g, "<br>")}</p></div>${fallback.html}`
        : fallback.html,
      text: introduction ? `${introduction}\n\n${fallback.text}` : fallback.text,
    };
  } catch (error) {
    console.error("[managed-lifecycle] override load failed:", error);
    return fallback;
  }
}
