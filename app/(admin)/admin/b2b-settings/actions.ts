"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
import { isWholeCredits } from "@/lib/business/credits";
import {
  fetchB2bSettings,
  writeB2bSetting,
  type B2bSettings,
  type EventTypeSetting,
  type GiftPackageSetting,
  type LandingCardSetting,
  type LandingCopySetting,
  LANDING_COPY_SLOTS,
} from "@/lib/settings/b2b";

interface ActionResult {
  success: boolean;
  error?: string;
}

async function requireAdmin(): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;

  const admin = createAdminClient();
  const { data } = await admin.from("users").select("role").eq("id", user.id).maybeSingle();
  return data?.role === "admin";
}

export async function fetchB2bConfig(): Promise<B2bSettings | null> {
  if (!(await requireAdmin())) return null;
  return fetchB2bSettings();
}

/** #94 — package types shown on the landing page and in the gift wizard. */
export async function saveGiftPackages(
  packages: GiftPackageSetting[]
): Promise<ActionResult> {
  const t = await getTranslations("admin.b2bSettings.errors");
  if (!(await requireAdmin())) return { success: false, error: t("noPermission") };

  const cleaned: GiftPackageSetting[] = [];
  const seen = new Set<string>();
  for (const p of packages) {
    const key = p.key.trim().toLowerCase();
    const label = p.label.trim();
    if (!key || !label) return { success: false, error: t("packageKeyAndNameRequired") };
    // The key is stored on every past send; two packages sharing one would
    // merge unrelated history in the reports.
    if (seen.has(key)) return { success: false, error: t("duplicatePackageKey", { key }) };
    seen.add(key);
    cleaned.push({
      key,
      label,
      description: p.description.trim(),
      // Optional: an empty English field is stored as null so every reader
      // falls back to the Hebrew rather than showing a blank name.
      labelEn: p.labelEn?.trim() || null,
      descriptionEn: p.descriptionEn?.trim() || null,
      sessions: Math.max(0, Math.round(Number(p.sessions) || 0)),
      pricePerSession: Math.max(0, Number(p.pricePerSession) || 0),
    });
  }
  if (cleaned.length === 0) {
    return { success: false, error: t("atLeastOnePackage") };
  }

  await writeB2bSetting("giftPackages", cleaned);
  return { success: true };
}

/** #95 — event types behind the dashboard widget and the reminder emails. */
export async function saveEventTypes(types: EventTypeSetting[]): Promise<ActionResult> {
  const t = await getTranslations("admin.b2bSettings.errors");
  if (!(await requireAdmin())) return { success: false, error: t("noPermission") };

  const cleaned: EventTypeSetting[] = [];
  const seen = new Set<string>();
  for (const type of types) {
    const key = type.key.trim().toLowerCase();
    const label = type.label.trim();
    if (!key || !label) return { success: false, error: t("eventKeyAndNameRequired") };
    if (seen.has(key)) return { success: false, error: t("duplicateEventKey", { key }) };
    seen.add(key);
    // Only two dates exist on an employee record, so a new event type has to
    // hang off one of them.
    if (type.field !== "date_of_birth" && type.field !== "start_date") {
      return { success: false, error: t("invalidDateField") };
    }
    cleaned.push({ key, label, labelEn: type.labelEn?.trim() || null, field: type.field });
  }

  await writeB2bSetting("eventTypes", cleaned);
  return { success: true };
}

/** #96 — minimums and the preset amounts offered in the wizard. */
export async function savePricing(input: {
  minGiftAmount: number;
  minRetainerAmount: number;
  amountPresets: number[];
  creditPrice: number;
}): Promise<ActionResult> {
  const t = await getTranslations("admin.b2bSettings.errors");
  if (!(await requireAdmin())) return { success: false, error: t("noPermission") };

  if (!(input.minGiftAmount > 0) || !(input.minRetainerAmount > 0)) {
    return { success: false, error: t("minimumsMustBePositive") };
  }
  // The retainer floor is also a database CHECK constraint, so lowering it here
  // alone would produce a constraint violation on the next plan.
  if (input.minRetainerAmount < 150) {
    return { success: false, error: t("retainerFloorEnforcedInDatabase") };
  }

  const presets = [...new Set(input.amountPresets.filter((a) => a > 0))].sort((a, b) => a - b);
  if (presets.length === 0) {
    return { success: false, error: t("atLeastOnePreset") };
  }

  // Client notes 2026-10-20 — benefits are bought in whole credits, so every
  // amount an organisation can pick has to be one.
  if (!(input.creditPrice > 0)) return { success: false, error: t("creditPriceMustBePositive") };
  if (
    ![input.minGiftAmount, input.minRetainerAmount, ...presets].every((amount) =>
      isWholeCredits(amount, input.creditPrice)
    )
  ) {
    return { success: false, error: t("amountsMustBeWholeCredits", { price: input.creditPrice }) };
  }

  await writeB2bSetting("minGiftAmount", input.minGiftAmount);
  await writeB2bSetting("minRetainerAmount", input.minRetainerAmount);
  await writeB2bSetting("amountPresets", presets);
  await writeB2bSetting("creditPrice", input.creditPrice);
  return { success: true };
}

/** #99 — landing page cards, editable without a deploy. */
export async function saveLandingCards(cards: LandingCardSetting[]): Promise<ActionResult> {
  const t = await getTranslations("admin.b2bSettings.errors");
  if (!(await requireAdmin())) return { success: false, error: t("noPermission") };

  const cleaned = cards
    .map((c) => ({
      key: c.key.trim(),
      title: c.title.trim(),
      body: c.body.trim(),
      titleEn: c.titleEn?.trim() || null,
      bodyEn: c.bodyEn?.trim() || null,
      tagline: c.tagline?.trim() || null,
      taglineEn: c.taglineEn?.trim() || null,
    }))
    .filter((c) => c.title.length > 0);
  if (cleaned.length === 0) {
    return { success: false, error: t("atLeastOneCard") };
  }

  await writeB2bSetting("landingCards", cleaned);
  return { success: true };
}

/**
 * #99 — hero, section headings and button labels on the business landing page.
 *
 * Unlike the card lists, an empty result is a legitimate state: it means
 * "no overrides, use the shipped copy", so there is no atLeastOne guard.
 * Blank slots are dropped rather than stored, which is what makes clearing a
 * field in the form restore the default.
 */
export async function saveLandingCopy(rows: LandingCopySetting[]): Promise<ActionResult> {
  const t = await getTranslations("admin.b2bSettings.errors");
  if (!(await requireAdmin())) return { success: false, error: t("noPermission") };

  const allowed = new Set<string>(LANDING_COPY_SLOTS.map((s) => s.key));
  const cleaned = rows
    .filter((r) => allowed.has(r.key))
    .map((r) => ({
      key: r.key,
      value: r.value.trim(),
      valueEn: r.valueEn?.trim() || null,
    }))
    // A slot with neither language filled in carries no override.
    .filter((r) => r.value.length > 0 || (r.valueEn ?? "").length > 0);

  await writeB2bSetting("landingCopy", cleaned);
  return { success: true };
}
