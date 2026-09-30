"use server";

import { requireAdmin } from "@/lib/auth/require-admin";
import { logAdminAction } from "@/lib/admin/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { approvePractitioner, rejectPractitioner, setPractitionerRemoved } from "./actions";

/**
 * The therapists list's and detail page's approve / reject / remove, with an audit-log row for
 * each (client admin requirements 2026-09-10 §7). They call the same actions
 * the detail page uses — the decision logic, the emails and the publication
 * rule live there — and add who did it once it has succeeded. Suspend and
 * delete log themselves (./actions.ts).
 */

async function nameOf(practitionerId: string): Promise<string | null> {
  const { data } = await createAdminClient()
    .from("practitioner_profiles")
    .select("display_name")
    .eq("id", practitionerId)
    .maybeSingle();
  return (data?.display_name as string | null) ?? null;
}

export async function approvePractitionerAudited(
  practitionerId: string,
  /** The detail page's edits made while approving — passed straight through. */
  edits?: Parameters<typeof approvePractitioner>[1]
) {
  const adminUser = await requireAdmin();
  const result = await approvePractitioner(practitionerId, edits);
  if (result.success) {
    await logAdminAction({
      adminId: adminUser.id,
      entityType: "practitioner",
      entityId: practitionerId,
      action: "approve",
      details: { name: await nameOf(practitionerId) },
    });
  }
  return result;
}

export async function rejectPractitionerAudited(practitionerId: string, reason: string) {
  const adminUser = await requireAdmin();
  const result = await rejectPractitioner(practitionerId, reason);
  if (result.success) {
    await logAdminAction({
      adminId: adminUser.id,
      entityType: "practitioner",
      entityId: practitionerId,
      action: "reject",
      details: { name: await nameOf(practitionerId), reason: reason.trim() || null },
    });
  }
  return result;
}

export async function setPractitionerRemovedAudited(practitionerId: string, removed: boolean) {
  const adminUser = await requireAdmin();
  const result = await setPractitionerRemoved(practitionerId, removed);
  if (result.success) {
    await logAdminAction({
      adminId: adminUser.id,
      entityType: "practitioner",
      entityId: practitionerId,
      action: removed ? "remove" : "restore",
      details: { name: await nameOf(practitionerId) },
    });
  }
  return result;
}
