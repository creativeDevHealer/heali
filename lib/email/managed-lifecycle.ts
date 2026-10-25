import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { emailDirection, type Locale } from "@/lib/email/locale";
import { MANAGED_EMAIL_KINDS, type ManagedEmailKind } from "@/lib/email/managed-kinds";

export {
  MANAGED_AUTOMATIC_KINDS,
  MANAGED_EMAIL_KINDS,
  MANAGED_LIFECYCLE_KINDS,
  REPLACES_INTRO_KINDS,
  type ManagedEmailKind,
} from "@/lib/email/managed-kinds";

export interface ManagedLifecycleCopy {
  kind: string;
  locale: Locale;
  subject: string;
  introduction: string;
}

/** What a template needs from a saved row; both blank means "shipped wording". */
export interface ManagedCopy {
  subject: string;
  introduction: string;
}

// One key for every editable email: the name predates the account emails, and
// keeping it means the lifecycle copy admins already saved carries over as is.
const KEY = "managed_lifecycle_email_copy";

export async function fetchManagedLifecycleCopy(): Promise<ManagedLifecycleCopy[]> {
  const { data, error } = await createAdminClient().from("platform_settings")
    .select("value").eq("key", KEY).maybeSingle();
  if (error) throw new Error("Could not load email templates");
  return Array.isArray(data?.value) ? data.value as ManagedLifecycleCopy[] : [];
}

export function isValidManagedCopy(row: ManagedLifecycleCopy): boolean {
  const allowed = new Set<string>(MANAGED_EMAIL_KINDS);
  // Rows arrive from the admin screen through a server action — check the shape too.
  return !!row && typeof row === "object" && allowed.has(row.kind) && ["he", "en"].includes(row.locale) &&
    typeof row.subject === "string" && typeof row.introduction === "string" &&
    row.subject.length <= 160 && row.introduction.length <= 2000;
}

export async function saveManagedLifecycleCopy(rows: ManagedLifecycleCopy[]): Promise<boolean> {
  if (!Array.isArray(rows) || rows.some((row) => !isValidManagedCopy(row))) return false;
  const cleaned = rows.map((row) => ({
    kind: row.kind,
    locale: row.locale,
    subject: row.subject.trim(),
    introduction: row.introduction.trim(),
  })).filter((row) => row.subject || row.introduction);
  const { error } = await createAdminClient().from("platform_settings").upsert({
    key: KEY, value: cleaned, updated_at: new Date().toISOString(),
  }, { onConflict: "key" });
  return !error;
}

/**
 * The saved copy for one email, or null — on any failure too: a sign-up code
 * must still go out with the default wording if the settings can't be read.
 */
export async function managedCopyFor(kind: ManagedEmailKind, locale: Locale): Promise<ManagedCopy | null> {
  try {
    const row = (await fetchManagedLifecycleCopy()).find((item) => item.kind === kind && item.locale === locale);
    if (!row) return null;
    const copy = { subject: (row.subject ?? "").trim(), introduction: (row.introduction ?? "").trim() };
    return copy.subject || copy.introduction ? copy : null;
  } catch (error) {
    console.error("[managed-email] override load failed:", error);
    return null;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] ?? char);
}

/**
 * Apply a copy row by adding its paragraph above the email and swapping the
 * subject. Pure, so the admin preview can render an unsaved draft with it.
 */
export function withManagedCopy<T extends { subject: string; html: string; text?: string }>(
  copy: ManagedCopy | null,
  locale: Locale,
  fallback: T
): T {
  if (!copy) return fallback;
  const introduction = copy.introduction.trim();
  return {
    ...fallback,
    subject: copy.subject.trim() || fallback.subject,
    html: introduction
      ? `<div dir="${emailDirection(locale)}" style="max-width:600px;margin:0 auto;font-family:Arial,sans-serif;line-height:1.5"><p>${escapeHtml(introduction).replace(/\n/g, "<br>")}</p></div>${fallback.html}`
      : fallback.html,
    ...(fallback.text !== undefined
      ? { text: introduction ? `${introduction}\n\n${fallback.text}` : fallback.text }
      : {}),
  };
}

export async function applyManagedLifecycleCopy<T extends { subject: string; html: string; text?: string }>(
  kind: ManagedEmailKind,
  locale: Locale,
  fallback: T
): Promise<T> {
  return withManagedCopy(await managedCopyFor(kind, locale), locale, fallback);
}
