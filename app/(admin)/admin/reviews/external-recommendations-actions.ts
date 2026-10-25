"use server";

import { getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { logAdminAction } from "@/lib/admin/audit";
import { isMissingTableError } from "@/lib/supabase/schema-errors";
import type {
  ExternalRecommendation,
  ExternalRecommendationStatus,
} from "@/lib/external-recommendations/constants";
import {
  EXTERNAL_RECOMMENDATIONS_TABLE,
  toExternalRecommendations,
  type ExternalRecommendationRow,
} from "@/lib/external-recommendations/server";

// ── External recommendation screenshots — client notes 2026-10-25 ──────────
// A therapist uploads screenshots of recommendations received elsewhere; each
// waits here as 'pending'. Only approved ones appear on the public profile, and
// none of them ever touch the rating — that stays Heali reviews only.

export interface AdminExternalRecommendation extends ExternalRecommendation {
  practitionerId: string;
  practitionerName: string;
}

export async function fetchExternalRecommendations(
  status: ExternalRecommendationStatus = "pending"
): Promise<AdminExternalRecommendation[]> {
  await requireAdmin();
  const admin = createAdminClient();

  const { data, error } = await admin
    .from(EXTERNAL_RECOMMENDATIONS_TABLE)
    .select("id, practitioner_id, image_path, status, created_at")
    .eq("status", status)
    // Oldest first while waiting, so nothing sits at the bottom forever.
    .order("created_at", { ascending: status === "pending" })
    .limit(100);
  if (error) {
    // Before the migration has run there's simply nothing to moderate.
    if (isMissingTableError(error)) return [];
    throw new Error(error.message);
  }
  const rows = (data ?? []) as ExternalRecommendationRow[];
  if (rows.length === 0) return [];

  const practitionerIds = [...new Set(rows.map((r) => r.practitioner_id))];
  const { data: profiles } = await admin
    .from("practitioner_profiles")
    .select("id, user_id, display_name")
    .in("id", practitionerIds);
  const userIds = (profiles ?? []).map((p: { user_id: string }) => p.user_id);
  const { data: users } = userIds.length
    ? await admin.from("users").select("id, full_name").in("id", userIds)
    : { data: [] };
  const fullNames = new Map(
    (users ?? []).map((u: { id: string; full_name: string | null }) => [u.id, u.full_name ?? ""])
  );
  const names = new Map(
    (profiles ?? []).map((p: { id: string; user_id: string; display_name: string | null }) => [
      p.id,
      p.display_name || fullNames.get(p.user_id) || "",
    ])
  );

  const items = await toExternalRecommendations(rows);
  return items.map((item, i) => ({
    ...item,
    practitionerId: rows[i].practitioner_id,
    practitionerName: names.get(rows[i].practitioner_id) ?? "",
  }));
}

export async function setExternalRecommendationStatus(
  id: string,
  status: Exclude<ExternalRecommendationStatus, "pending">
): Promise<{ success: boolean; error?: string }> {
  const adminUser = await requireAdmin();
  const t = await getTranslations("adminPanel.externalRecommendations");
  if (status !== "approved" && status !== "rejected") {
    return { success: false, error: t("updateFailed") };
  }

  const now = new Date().toISOString();
  const { data, error } = await createAdminClient()
    .from(EXTERNAL_RECOMMENDATIONS_TABLE)
    .update({ status, reviewed_by: adminUser.id, reviewed_at: now, updated_at: now })
    .eq("id", id)
    .select("id, practitioner_id");
  if (error || !data || data.length === 0) {
    if (error) console.error("[setExternalRecommendationStatus] failed:", error);
    return { success: false, error: t("updateFailed") };
  }

  await logAdminAction({
    adminId: adminUser.id,
    entityType: "external_recommendation",
    entityId: id,
    action: status === "approved" ? "approve" : "reject",
    details: { practitionerId: data[0].practitioner_id as string },
  });
  return { success: true };
}
