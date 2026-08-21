"use server";

import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { inngest } from "@/lib/inngest/client";
import { isGoogleCalendarEnabled } from "@/lib/google/calendar";

/**
 * The therapist's side of Google Calendar sync — therapist note #35.
 *
 * The connection row holds OAuth tokens, so it is never read through the
 * user's own client: these actions go through the service role and hand back
 * only what the UI needs to show — which account is linked, when it last
 * synced, and whether it needs reconnecting.
 */

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface CalendarConnectionStatus {
  /** False when the OAuth client is not configured — the UI says so. */
  available: boolean;
  connected: boolean;
  accountEmail: string | null;
  lastSyncedAt: string | null;
  /** Set when the last sync failed; "reauth_required" means reconnect. */
  lastError: string | null;
  /** Busy windows currently mirrored from the calendar. */
  busyWindowCount: number;
}

async function practitionerIdForCurrentUser(): Promise<string | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();

  return (profile?.id as string) ?? null;
}

export async function fetchCalendarConnection(): Promise<CalendarConnectionStatus> {
  const empty: CalendarConnectionStatus = {
    available: isGoogleCalendarEnabled(),
    connected: false,
    accountEmail: null,
    lastSyncedAt: null,
    lastError: null,
    busyWindowCount: 0,
  };

  const practitionerId = await practitionerIdForCurrentUser();
  if (!practitionerId) return empty;

  const admin = createAdminClient();
  const [{ data: connection }, { count }] = await Promise.all([
    admin
      .from("practitioner_calendar_connections")
      .select("account_email, last_synced_at, last_error")
      .eq("practitioner_id", practitionerId)
      .maybeSingle(),
    admin
      .from("practitioner_busy_windows")
      .select("id", { count: "exact", head: true })
      .eq("practitioner_id", practitionerId)
      .eq("source", "google")
      .gte("busy_date", new Date().toISOString().slice(0, 10)),
  ]);

  if (!connection) return empty;

  return {
    available: empty.available,
    connected: true,
    accountEmail: (connection.account_email as string) ?? null,
    lastSyncedAt: (connection.last_synced_at as string) ?? null,
    lastError: (connection.last_error as string) ?? null,
    busyWindowCount: count ?? 0,
  };
}

/**
 * Asks for an immediate sync.
 *
 * Queued rather than run inline so the button responds at once; the therapist
 * refreshes the status to see the result. Falls back to syncing inline when
 * the queue is unreachable, since a "sync now" that silently does nothing is
 * worse than a slow one.
 */
export async function requestCalendarSync(): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const practitionerId = await practitionerIdForCurrentUser();
  if (!practitionerId) return { success: false, error: t("practitionerProfileNotFound") };

  try {
    await inngest.send({
      name: "practitioner/calendar.sync-requested",
      data: { practitionerId },
    });
    return { success: true };
  } catch (err) {
    console.error("[calendar-actions] queueing sync failed:", err);
    const { syncPractitionerCalendar } = await import("@/lib/google/sync");
    const outcome = await syncPractitionerCalendar(practitionerId);
    return outcome.ok ? { success: true } : { success: false, error: t("calendarSyncFailed") };
  }
}

/**
 * Unlinks the calendar and clears everything it put there.
 *
 * The mirrored busy windows go with it — leaving them behind would keep
 * blocking slots the therapist can no longer see the reason for.
 */
export async function disconnectCalendar(): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const practitionerId = await practitionerIdForCurrentUser();
  if (!practitionerId) return { success: false, error: t("practitionerProfileNotFound") };

  const admin = createAdminClient();
  const { error } = await admin
    .from("practitioner_calendar_connections")
    .delete()
    .eq("practitioner_id", practitionerId);

  if (error) {
    console.error("[calendar-actions] disconnect failed:", error);
    return { success: false, error: t("calendarDisconnectFailed") };
  }

  await admin
    .from("practitioner_busy_windows")
    .delete()
    .eq("practitioner_id", practitionerId)
    .eq("source", "google");

  return { success: true };
}
