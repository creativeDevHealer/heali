import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/** Postgres unique-violation code, as Supabase reports it. */
export const UNIQUE_VIOLATION = "23505";

/**
 * Frees an email address still held by an orphaned `users` row — one whose
 * login was deleted from Supabase Auth while the Heali row stayed behind.
 *
 * `users.email` is unique, so without this the same person could never get a
 * row again: signing up anew, or with Google, fails on the email and leaves a
 * login with no role, which the site then treats as a guest.
 *
 * Only a row with no login behind it is ever touched, and nothing is deleted:
 * the orphan keeps its history under a placeholder address. Returns true when
 * the address was freed, so the caller can retry its insert once.
 */
export async function releaseOrphanedEmail(email: string, newUserId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data: holder } = await admin
    .from("users")
    .select("id")
    .eq("email", email)
    .maybeSingle();
  if (!holder || holder.id === newUserId) return false;

  // A live login means a real, current account — never touch it. Anything but
  // a clear "not found" (a network error, say) also leaves it alone.
  const { data, error } = await admin.auth.admin.getUserById(holder.id as string);
  if (data?.user) return false;
  const notFound = error && (error.status === 404 || /not.?found/i.test(error.message));
  if (!notFound) return false;

  const { error: updateError } = await admin
    .from("users")
    .update({ email: `orphaned+${holder.id}@invalid.heali`, updated_at: new Date().toISOString() })
    .eq("id", holder.id);
  if (updateError) {
    console.error("[releaseOrphanedEmail] could not free the address:", updateError.message);
    return false;
  }
  console.warn("[releaseOrphanedEmail] freed an address held by an orphaned row:", holder.id);
  return true;
}

/**
 * Creates a `users` row with the service-role client. If the email is still
 * held by an orphaned row (see above), frees it and tries once more — the one
 * place every sign-up path goes through, so none of them can strand a login
 * without a role.
 */
export async function insertUserRow(
  row: { id: string; email: string } & Record<string, unknown>
): Promise<{ error: { message: string; code?: string } | null }> {
  const admin = createAdminClient();
  const first = await admin.from("users").insert(row);
  if (first.error?.code !== UNIQUE_VIOLATION) return { error: first.error };
  if (!(await releaseOrphanedEmail(row.email, row.id))) return { error: first.error };
  const retry = await admin.from("users").insert(row);
  return { error: retry.error };
}
