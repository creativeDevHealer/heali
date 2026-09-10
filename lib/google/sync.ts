import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  fetchBusyIntervals,
  isGoogleCalendarEnabled,
  refreshAccessToken,
  toLocalBusyWindows,
} from "./calendar";

/**
 * Pulling a therapist's busy times into their Heali availability — note #35.
 *
 * Shared by the hourly job and the "sync now" button so both take exactly the
 * same path; the button is just a manual trigger of the scheduled work.
 */

/** How far ahead to mirror. Matches roughly how far out patients can book. */
export const SYNC_HORIZON_DAYS = 60;

export interface SyncOutcome {
  ok: boolean;
  /** Busy windows written. Zero is a valid result — a genuinely free calendar. */
  windows?: number;
  error?: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface ConnectionRow {
  id: string;
  practitioner_id: string;
  access_token: string;
  refresh_token: string | null;
  access_token_expires_at: string | null;
  calendar_ids: string[] | null;
  sync_enabled: boolean;
}

/**
 * A valid access token, refreshing first if the stored one has lapsed.
 *
 * Returns null when the grant is gone — the therapist revoked access in their
 * Google account, or the refresh token was never issued. The caller records
 * that as an error so the UI can ask them to reconnect.
 */
export async function usableAccessToken(connection: ConnectionRow): Promise<string | null> {
  const expiresAt = connection.access_token_expires_at
    ? new Date(connection.access_token_expires_at)
    : null;
  const stillValid = expiresAt !== null && expiresAt.getTime() > Date.now();
  if (stillValid) return connection.access_token;

  if (!connection.refresh_token) return null;

  const refreshed = await refreshAccessToken(connection.refresh_token);
  if (!refreshed) return null;

  const admin = createAdminClient();
  await admin
    .from("practitioner_calendar_connections")
    .update({
      access_token: refreshed.accessToken,
      refresh_token: refreshed.refreshToken,
      access_token_expires_at: refreshed.expiresAt.toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", connection.id);

  return refreshed.accessToken;
}

export async function syncPractitionerCalendar(practitionerId: string): Promise<SyncOutcome> {
  if (!isGoogleCalendarEnabled()) {
    return { ok: false, error: "not_configured" };
  }

  const admin = createAdminClient();
  const { data: connection } = await admin
    .from("practitioner_calendar_connections")
    .select("id, practitioner_id, access_token, refresh_token, access_token_expires_at, calendar_ids, sync_enabled")
    .eq("practitioner_id", practitionerId)
    .maybeSingle<ConnectionRow>();

  if (!connection) return { ok: false, error: "not_connected" };
  if (!connection.sync_enabled) return { ok: false, error: "sync_disabled" };

  const recordFailure = async (error: string) => {
    await admin
      .from("practitioner_calendar_connections")
      .update({ last_error: error, updated_at: new Date().toISOString() })
      .eq("id", connection.id);
    return { ok: false, error };
  };

  const accessToken = await usableAccessToken(connection);
  if (!accessToken) return recordFailure("reauth_required");

  const from = new Date();
  const to = new Date();
  to.setDate(to.getDate() + SYNC_HORIZON_DAYS);

  const intervals = await fetchBusyIntervals(
    accessToken,
    from,
    to,
    connection.calendar_ids ?? []
  );
  // null is a failed call, not an empty calendar. Leaving the previous windows
  // in place is the safe read: worst case a therapist manually frees a slot,
  // versus double-booking them against a real appointment.
  if (intervals === null) return recordFailure("fetch_failed");

  const windows = toLocalBusyWindows(intervals).filter((w) => w.busyDate >= today());

  // Replace the horizon wholesale. freeBusy has no stable ids to diff against,
  // and an event deleted in Google has to disappear here too — so the only
  // correct model is "what Google says now IS the state".
  const { error: deleteError } = await admin
    .from("practitioner_busy_windows")
    .delete()
    .eq("practitioner_id", practitionerId)
    .eq("source", "google")
    .gte("busy_date", today());
  if (deleteError) {
    console.error("[google-calendar] clearing old windows failed:", deleteError);
    return recordFailure("write_failed");
  }

  if (windows.length > 0) {
    const { error: insertError } = await admin.from("practitioner_busy_windows").insert(
      windows.map((w) => ({
        practitioner_id: practitionerId,
        source: "google",
        busy_date: w.busyDate,
        start_time: w.startTime,
        end_time: w.endTime,
      }))
    );
    if (insertError) {
      console.error("[google-calendar] writing windows failed:", insertError);
      return recordFailure("write_failed");
    }
  }

  await admin
    .from("practitioner_calendar_connections")
    .update({
      last_synced_at: new Date().toISOString(),
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", connection.id);

  return { ok: true, windows: windows.length };
}
