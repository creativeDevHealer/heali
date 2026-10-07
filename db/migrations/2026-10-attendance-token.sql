-- Client, 2026-10-06: "the therapist shows a barcode, the patient photographs
-- it, and it is redeemed without logging in".
--
-- The QR the patient scans today identifies the THERAPIST (a fixed token on
-- practitioner_profiles), so the server can only tell which appointment to
-- complete from the signed-in patient. A per-appointment token moves that
-- identity into the code itself: one booking, one use, valid on the day only —
-- which also makes it safer than the fixed card it replaces.
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS attendance_token uuid;

-- Lookup is by token on a public page, and a token must never match two rows.
CREATE UNIQUE INDEX IF NOT EXISTS bookings_attendance_token_key
  ON public.bookings (attendance_token)
  WHERE attendance_token IS NOT NULL;
