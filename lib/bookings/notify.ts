import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * In-app notification to every admin.
 *
 * Structured data only, like every other notification row: the panel builds the
 * sentence in whatever language the admin is using when they open it.
 */
export async function notifyAdmins(type: string, payload: Record<string, unknown>): Promise<void> {
  const admin = createAdminClient();
  const { data: admins } = await admin.from("users").select("id").eq("role", "admin");
  if (!admins || admins.length === 0) return;
  const { error } = await admin
    .from("notifications")
    .insert(admins.map((a: { id: string }) => ({ user_id: a.id, type, payload })));
  if (error) console.error("[notifyAdmins] insert failed:", error, { type });
}

/** The two people a booking concerns, as the lifecycle notices address them. */
export interface BookingParties {
  patient: { id: string; name: string; email: string | null };
  practitioner: { profileId: string; userId: string | null; name: string; email: string | null };
}

export async function loadBookingParties(
  patientId: string,
  practitionerId: string
): Promise<BookingParties> {
  const admin = createAdminClient();
  const [{ data: patient }, { data: profile }] = await Promise.all([
    admin.from("users").select("full_name, email").eq("id", patientId).maybeSingle(),
    admin
      .from("practitioner_profiles")
      .select("user_id, display_name, users!inner ( full_name, email )")
      .eq("id", practitionerId)
      .maybeSingle(),
  ]);
  const owner = profile?.users as unknown as { full_name: string | null; email: string | null } | null;
  return {
    patient: {
      id: patientId,
      name: (patient?.full_name as string | null) ?? "",
      email: (patient?.email as string | null) ?? null,
    },
    practitioner: {
      profileId: practitionerId,
      userId: (profile?.user_id as string | null) ?? null,
      // The name the patient booked under — the account name, or the public
      // display name when the account has none.
      name: owner?.full_name || (profile?.display_name as string | null) || "",
      email: owner?.email ?? null,
    },
  };
}
