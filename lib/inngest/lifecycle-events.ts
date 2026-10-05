import "server-only";

import { inngest } from "./client";

/**
 * The events behind the lifecycle emails — client notes 2026-10-04 (part 3);
 * the jobs that answer them are in lib/inngest/lifecycle-emails.ts.
 *
 *   - patient/registration.completed — the address is verified, or a Google
 *     sign-up finished its details (lib/auth/welcome-email.ts)
 *   - booking/completed — a treatment took place: the patient scanned the QR
 *     (app/(public)/scan) or an admin approved the therapist's "it took place"
 *     report (app/(admin)/admin/pending/outcome-actions.ts)
 *   - package/session.used — a booking drew a session from a package
 *     (app/(public)/practitioners/[id]/book/actions.ts)
 *
 * Each carries an id, so Inngest drops a repeat of the same event sent within
 * 24 hours; the jobs' own once-only check (automated_email_log) covers the
 * rest. Best-effort, like every emit in the app: a failure is logged and never
 * affects what triggered it, and without INNGEST_EVENT_KEY nothing runs.
 */
export type LifecycleEvent =
  | { name: "patient/registration.completed"; data: { userId: string } }
  | { name: "booking/completed"; data: { bookingId: string; source: "qr_scan" | "manual_report" } }
  | { name: "package/session.used"; data: { patientPackageId: string; bookingId: string } };

function eventId(event: LifecycleEvent): string {
  switch (event.name) {
    case "patient/registration.completed":
      return `registration-completed-${event.data.userId}`;
    case "booking/completed":
      return `booking-completed-${event.data.bookingId}`;
    case "package/session.used":
      return `package-session-used-${event.data.bookingId}`;
  }
}

export async function emitLifecycleEvent(event: LifecycleEvent): Promise<void> {
  try {
    await inngest.send({ id: eventId(event), name: event.name, data: event.data });
  } catch (err) {
    console.error(`[lifecycle] ${event.name} not sent:`, err);
  }
}
