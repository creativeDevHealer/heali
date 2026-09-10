-- Two-way Google Calendar sync (client request, 2026-09).
--
-- A confirmed booking is written to the therapist's Google Calendar
-- (lib/google/events.ts). The event id is kept on the booking so that
-- approving twice doesn't create a second event, and so a cancellation or a
-- reschedule can remove the right one.
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS google_event_id text;
