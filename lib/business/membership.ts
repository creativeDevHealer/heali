import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Where an organisation lands (client notes, 2026-09-17): its employee
 * management page — not the send-a-gift wizard and not the patient home.
 */
export const ORG_HOME = "/business/dashboard/employees";

/**
 * Whether this account belongs to an organisation. Org users sign in with an
 * ordinary patient account, so their role says nothing — membership lives in
 * `org_members`, counted once the invitation has been accepted.
 */
export async function isOrgMember(userId: string): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("org_members")
    .select("org_id")
    .eq("user_id", userId)
    .not("joined_at", "is", null)
    .limit(1)
    .maybeSingle();
  return Boolean(data);
}
