"use server";

import { requireAdmin } from "@/lib/auth/require-admin";
import { fetchSiteCopySettings, writeSiteCopy } from "@/lib/settings/site-copy";
import type { SiteCopySetting } from "@/lib/settings/site-copy-slots";

export async function fetchSiteCopyForAdmin(): Promise<SiteCopySetting[]> {
  await requireAdmin();
  return fetchSiteCopySettings();
}

export async function saveSiteCopy(rows: SiteCopySetting[]): Promise<{ success: boolean }> {
  await requireAdmin();
  return { success: await writeSiteCopy(rows) };
}
