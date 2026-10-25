import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The admin audit log (db/migrations/2026-10-content.sql) — who approved,
 * rejected, suspended, edited or deleted what, and when.
 *
 * Best effort on purpose, like the admin_booking_actions inserts: the action has
 * already happened when this runs, and failing it because the log row couldn't
 * be written (e.g. before the migration has run) would be worse than a gap in
 * the log. Failures are logged and swallowed; this never throws.
 */

// "external_recommendation" — a therapist's screenshot of a recommendation from
// elsewhere (client notes 2026-10-25).
export type AuditEntity = "practitioner" | "article" | "review" | "external_recommendation";

type AuditValue = string | number | boolean | null | undefined;

export async function logAdminAction(entry: {
  adminId: string;
  entityType: AuditEntity;
  entityId: string;
  action: string;
  /** Enough to read the row later without the entity — it may be gone. */
  details?: Record<string, AuditValue>;
}): Promise<void> {
  try {
    const { error } = await createAdminClient()
      .from("admin_audit_log")
      .insert({
        admin_id: entry.adminId,
        entity_type: entry.entityType,
        entity_id: entry.entityId,
        action: entry.action,
        details: entry.details ?? {},
      });
    if (error) console.error("[logAdminAction] insert failed:", error.message, entry.entityType, entry.action);
  } catch (err) {
    console.error("[logAdminAction] failed:", err);
  }
}
