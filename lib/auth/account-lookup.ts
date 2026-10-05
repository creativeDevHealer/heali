import "server-only";

import type { User } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Finding the Supabase Auth account behind an email address.
 *
 * The Admin API has no "get user by email", and the old sign-up recovery only
 * scanned the first page of 200 accounts — past that, an abandoned unconfirmed
 * sign-up could never be recovered, and the person was told their address was
 * already registered (and never got a verification email). Every sign-up path
 * writes a `users` row with the same id (lib/auth/orphaned-email.ts), so the
 * row is the index: one lookup, then the account by id.
 */

type Admin = ReturnType<typeof createAdminClient>;

/** Both the address as typed and lowercased — stored rows are lowercase, older ones may not be. */
function spellings(email: string): string[] {
  const trimmed = email.trim();
  return [...new Set([trimmed, trimmed.toLowerCase()])].filter(Boolean);
}

/** Through the `users` row only — cheap enough to run per keystroke-debounce. */
export async function findAuthUserViaProfile(admin: Admin, email: string): Promise<User | null> {
  const wanted = email.trim().toLowerCase();
  if (!wanted) return null;
  const { data: rows } = await admin.from("users").select("id").in("email", spellings(email));
  for (const row of rows ?? []) {
    const { data } = await admin.auth.admin.getUserById(row.id as string);
    if (data?.user && (data.user.email ?? "").toLowerCase() === wanted) return data.user;
  }
  return null;
}

/**
 * The account for an address: through the `users` row first, then — for an
 * account whose row was never written — by paging the Auth user list.
 */
export async function findAuthUserByEmail(admin: Admin, email: string): Promise<User | null> {
  const viaProfile = await findAuthUserViaProfile(admin, email);
  if (viaProfile) return viaProfile;

  const wanted = email.trim().toLowerCase();
  const perPage = 1000;
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error || !data) return null;
    const match = data.users.find((u) => (u.email ?? "").toLowerCase() === wanted);
    if (match) return match;
    if (data.users.length < perPage) return null;
  }
  return null;
}
