"use server";

import { requireAdmin } from "@/lib/auth/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";

export interface PractitionerSuspension {
  /** False until the 2026-10 content migration adds the columns. */
  available: boolean;
  suspendedAt: string | null;
  reason: string | null;
}

/**
 * Whether Heali has suspended this therapist (Agreement §18.2), for the admin
 * therapist page. `*` so it reads before the migration adds the columns.
 */
export async function fetchPractitionerSuspension(
  practitionerId: string
): Promise<PractitionerSuspension | null> {
  await requireAdmin();
  const { data } = await createAdminClient()
    .from("practitioner_profiles")
    .select("*")
    .eq("id", practitionerId)
    .maybeSingle();
  if (!data) return null;
  return {
    available: "suspended_at" in data,
    suspendedAt: (data.suspended_at as string | null) ?? null,
    reason: (data.suspension_reason as string | null) ?? null,
  };
}
