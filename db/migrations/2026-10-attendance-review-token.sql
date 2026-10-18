ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS attendance_review_token uuid;
CREATE UNIQUE INDEX IF NOT EXISTS bookings_attendance_review_token_key
  ON public.bookings (attendance_review_token)
  WHERE attendance_review_token IS NOT NULL;
