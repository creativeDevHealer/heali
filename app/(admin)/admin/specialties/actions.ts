"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getLocale, getTranslations } from "next-intl/server";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  localisedNameMap,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";

interface PendingSpecialty {
  id: string;
  name: string;
  domainName: string;
  createdAt: string;
}

export async function fetchPendingSpecialties(): Promise<PendingSpecialty[]> {
  await requireAdmin();
  const supabase = createAdminClient();
  // Both names are shown verbatim in the review queue, so they follow the
  // admin's locale; an untranslated row still reads as the Hebrew it was
  // proposed in.
  const locale = (await getLocale()) as Locale;
  const { data } = await supabase
    .from("specialties")
    .select("id, name, name_en, domain_id, created_at")
    .eq("is_active", false)
    .order("created_at", { ascending: false });

  if (!data || data.length === 0) return [];

  const domainIds = Array.from(new Set(data.map((s: { domain_id: string }) => s.domain_id)));
  const { data: domains } = await supabase
    .from("treatment_domains")
    .select(TAXONOMY_NAME_COLUMNS)
    .in("id", domainIds);
  const domainMap = localisedNameMap(domains ?? [], locale);

  return data.map(
    (s: {
      id: string;
      name: string;
      name_en: string | null;
      domain_id: string;
      created_at: string;
    }) => ({
      id: s.id,
      name: localisedName(s, locale),
      domainName: domainMap.get(s.domain_id) ?? "—",
      createdAt: s.created_at,
    })
  );
}

export async function approvePendingSpecialty(
  specialtyId: string
): Promise<{ success: boolean; error?: string }> {
  await requireAdmin();
  const t = await getTranslations("actionErrors");
  const supabase = createAdminClient();

  // Load the pending row to get its name
  const { data: row, error: rowErr } = await supabase
    .from("specialties")
    .select("id, name, name_en, domain_id, is_active")
    .eq("id", specialtyId)
    .single();
  if (rowErr || !row) return { success: false, error: t("specialtyNotFound") };
  if (row.is_active) return { success: true }; // already approved

  // Activate the original row
  const { error: updateErr } = await supabase
    .from("specialties")
    .update({ is_active: true })
    .eq("id", specialtyId);
  if (updateErr) return { success: false, error: t("specialtyApproveFailed") };

  // Propagate: ensure this specialty exists active under every active domain so
  // it shows up regardless of which domain a practitioner picks.
  const { data: domains } = await supabase
    .from("treatment_domains")
    .select("id")
    .eq("is_active", true);

  for (const d of domains ?? []) {
    const domainId = (d as { id: string }).id;
    if (domainId === row.domain_id) continue;
    const { data: exists } = await supabase
      .from("specialties")
      .select("id")
      .eq("name", row.name)
      .eq("domain_id", domainId)
      .limit(1);
    if (exists && exists.length > 0) continue;
    await supabase
      .from("specialties")
      // Carry the English name across too — a twin without it would render
      // Hebrew to an English reader while the original renders English.
      .insert({
        name: row.name,
        name_en: row.name_en,
        domain_id: domainId,
        is_active: true,
      });
  }

  return { success: true };
}

export async function rejectPendingSpecialty(
  specialtyId: string
): Promise<{ success: boolean; error?: string }> {
  await requireAdmin();
  const t = await getTranslations("actionErrors");
  const supabase = createAdminClient();

  // Remove this specialty from every practitioner profile that selected it,
  // then delete the row.
  const { data: profiles } = await supabase
    .from("practitioner_profiles")
    .select("id, specialty_ids")
    .contains("specialty_ids", [specialtyId]);

  for (const p of profiles ?? []) {
    const profile = p as { id: string; specialty_ids: string[] };
    const cleaned = (profile.specialty_ids ?? []).filter((id) => id !== specialtyId);
    await supabase
      .from("practitioner_profiles")
      .update({ specialty_ids: cleaned })
      .eq("id", profile.id);
  }

  const { error } = await supabase.from("specialties").delete().eq("id", specialtyId);
  if (error) return { success: false, error: t("specialtyRejectFailed") };
  return { success: true };
}
