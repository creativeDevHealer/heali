import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { APP_TIME_ZONE, isGoogleCalendarEnabled } from "./calendar";
import { usableAccessToken, type ConnectionRow } from "./sync";
import { sessionMinutes } from "@/lib/availability/duration";

/**
 * The second direction of Google Calendar sync (client request, 2026-09 —
 * "is there two-way Google Calendar sync with therapists?").
 *
 * `sync.ts` pulls a therapist's busy times INTO Heali. This pushes Heali
 * bookings OUT: a confirmed appointment appears in the therapist's own Google
 * Calendar, and disappears again if it is cancelled or moved back to pending.
 *
 * Everything here is best-effort. A calendar that can't be written to must
 * never block approving or cancelling a booking, so every failure is logged
 * and swallowed.
 */

const EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

/** Wall-clock arithmetic on the app's local date + HH:MM, never through instants. */
function localEnd(date: string, time: string, minutes: number): { date: string; time: string } {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + Math.floor(total / (24 * 60)));
  const inDay = total % (24 * 60);
  const hh = String(Math.floor(inDay / 60)).padStart(2, "0");
  const mm = String(inDay % 60).padStart(2, "0");
  return { date: day.toISOString().slice(0, 10), time: `${hh}:${mm}` };
}

async function connectionFor(practitionerId: string): Promise<ConnectionRow | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("practitioner_calendar_connections")
    .select("id, practitioner_id, access_token, refresh_token, access_token_expires_at, calendar_ids, sync_enabled")
    .eq("practitioner_id", practitionerId)
    .maybeSingle<ConnectionRow>();
  return data && data.sync_enabled ? data : null;
}

/** Put a confirmed booking into the therapist's Google Calendar. */
export async function addBookingToTherapistCalendar(bookingId: string): Promise<void> {
  if (!isGoogleCalendarEnabled()) return;
  try {
    const admin = createAdminClient();
    const { data: booking } = await admin
      .from("bookings")
      .select("id, practitioner_id, patient_id, scheduled_date, scheduled_time, domain_id, google_event_id, duration_minutes, for_minor, minor_name")
      .eq("id", bookingId)
      .maybeSingle();
    // Already on the calendar — approving twice mustn't create two events.
    if (!booking || booking.google_event_id) return;

    const connection = await connectionFor(booking.practitioner_id as string);
    if (!connection) return;
    const accessToken = await usableAccessToken(connection);
    if (!accessToken) return;

    const [{ data: patient }, { data: domain }] = await Promise.all([
      admin.from("users").select("full_name").eq("id", booking.patient_id).maybeSingle(),
      admin.from("treatment_domains").select("name").eq("id", booking.domain_id).maybeSingle(),
    ]);

    const date = booking.scheduled_date as string;
    const time = (booking.scheduled_time as string).slice(0, 5);
    // Terms §4 — the event lasts as long as the session that was booked.
    const end = localEnd(date, time, sessionMinutes(booking.duration_minutes));
    // The therapist's own calendar, so the summary is what they need at a
    // glance: which treatment, and with whom. For a minor that's the child,
    // with the parent who booked beside them.
    const who =
      booking.for_minor && booking.minor_name
        ? [booking.minor_name, patient?.full_name && `(${patient.full_name})`]
            .filter(Boolean)
            .join(" ")
        : patient?.full_name;
    const summary = ["Heali", domain?.name, who].filter(Boolean).join(" · ");

    const response = await fetch(EVENTS_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        summary,
        start: { dateTime: `${date}T${time}:00`, timeZone: APP_TIME_ZONE },
        end: { dateTime: `${end.date}T${end.time}:00`, timeZone: APP_TIME_ZONE },
        extendedProperties: { private: { healiBookingId: booking.id } },
      }),
      cache: "no-store",
    });
    if (!response.ok) {
      // 403 here usually means a connection made before bookings were pushed,
      // which granted only the free/busy scope — the therapist has to reconnect.
      console.error("[google-calendar] adding booking failed:", response.status, await response.text());
      return;
    }

    const event = (await response.json()) as { id?: string };
    if (event.id) {
      await admin.from("bookings").update({ google_event_id: event.id }).eq("id", booking.id);
    }
  } catch (err) {
    console.error("[google-calendar] adding booking threw:", err);
  }
}

/** Take a booking back off the therapist's calendar (cancelled, or moved back to pending). */
export async function removeBookingFromTherapistCalendar(bookingId: string): Promise<void> {
  if (!isGoogleCalendarEnabled()) return;
  try {
    const admin = createAdminClient();
    const { data: booking } = await admin
      .from("bookings")
      .select("id, practitioner_id, google_event_id")
      .eq("id", bookingId)
      .maybeSingle();
    if (!booking?.google_event_id) return;

    const connection = await connectionFor(booking.practitioner_id as string);
    const accessToken = connection ? await usableAccessToken(connection) : null;
    if (accessToken) {
      const response = await fetch(
        `${EVENTS_URL}/${encodeURIComponent(booking.google_event_id as string)}`,
        { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" }
      );
      // 404/410: the therapist already deleted it themselves — same outcome.
      if (!response.ok && response.status !== 404 && response.status !== 410) {
        console.error("[google-calendar] removing booking failed:", response.status, await response.text());
        return;
      }
    }

    await admin.from("bookings").update({ google_event_id: null }).eq("id", booking.id);
  } catch (err) {
    console.error("[google-calendar] removing booking threw:", err);
  }
}
