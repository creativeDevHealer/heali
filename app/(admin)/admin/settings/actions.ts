"use server";

import { requireAdmin } from "@/lib/auth/require-admin";
import { changeOwnPassword } from "@/lib/auth/password-change";

/**
 * The admin's own password — the current one is checked on the server, the
 * same as the patient and therapist pages (lib/auth/password-change.ts). It was
 * checked in the browser before, which a direct call skipped.
 */
export async function changeAdminPassword(currentPassword: string, newPassword: string) {
  await requireAdmin();
  return changeOwnPassword(currentPassword, newPassword);
}
