import { inngest } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import { isGoogleCalendarEnabled } from "@/lib/google/calendar";
import { syncPractitionerCalendar } from "@/lib/google/sync";

/**
 * Keeps linked Google Calendars mirrored into Heali availability — note #35.
 *
 * "…so the therapist's availability updates automatically based on their
 *  personal calendar" — automatically is the operative word, so this is a
 *  schedule, not something a therapist has to remember to press.
 *
 * Hourly is the right cadence: an appointment a therapist adds to their own
 * calendar should stop being bookable on Heali well before the day arrives,
 * and freeBusy is one cheap call per therapist.
 */
export const syncGoogleCalendars = inngest.createFunction(
  { id: "sync-google-calendars", name: "Mirror linked Google Calendars into availability" },
  { cron: "0 * * * *" },
  async ({ step }) => {
    if (!isGoogleCalendarEnabled()) {
      return { skipped: "GOOGLE_OAUTH_CLIENT_ID / SECRET not configured" };
    }

    const connections = await step.run("list-connections", async () => {
      const admin = createAdminClient();
      const { data } = await admin
        .from("practitioner_calendar_connections")
        .select("practitioner_id")
        .eq("provider", "google")
        .eq("sync_enabled", true);
      return (data ?? []).map((row) => row.practitioner_id as string);
    });

    if (connections.length === 0) return { synced: 0 };

    // Sequential on purpose. Each therapist is one freeBusy call, and a burst
    // of parallel requests is what gets an OAuth client rate-limited.
    let synced = 0;
    let failed = 0;
    for (const practitionerId of connections) {
      const outcome = await step.run(`sync-${practitionerId}`, () =>
        syncPractitionerCalendar(practitionerId)
      );
      if (outcome.ok) synced++;
      else failed++;
    }

    return { synced, failed };
  }
);

/**
 * On-demand sync for one therapist.
 *
 * Emitted when a therapist presses "sync now" so the button returns straight
 * away instead of holding the request open for a round trip to Google.
 */
export const syncOneGoogleCalendar = inngest.createFunction(
  {
    id: "sync-one-google-calendar",
    name: "Sync a single therapist's Google Calendar",
    // Repeated presses collapse into one run per therapist.
    concurrency: { key: "event.data.practitionerId", limit: 1 },
  },
  { event: "practitioner/calendar.sync-requested" },
  async ({ event, step }) => {
    const practitionerId = event.data.practitionerId as string;
    if (!practitionerId) return { skipped: "missing practitionerId" };

    return step.run("sync", () => syncPractitionerCalendar(practitionerId));
  }
);
