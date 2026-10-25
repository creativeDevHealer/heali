-- Availability on specific dates — client notes 2026-10-25 ("In availability
-- management, allow choosing specific dates as well, and allow the days the
-- practitioner marks to be specifically for the current week OR recurring").
--
-- Until now a therapist's hours were weekly-recurring only
-- (practitioner_availability, weekday 0–6); a date could only be taken away,
-- through availability_blocks. This table adds hours on one calendar date, on
-- top of the weekly hours. Slot generation (lib/availability/schedule.ts)
-- merges both, and blocks, Google Calendar busy time and other bookings apply
-- to the merged hours exactly as they did to the weekly ones.
--
-- Idempotent — safe to run more than once. The application reads this table
-- defensively (isMissingTableError) and keeps the weekly-only behaviour until
-- the migration has been applied.

-- Wall-clock local date + HH:MM, the same representation as
-- practitioner_availability.start_time and practitioner_busy_windows — the
-- availability model never mixes in instants.
CREATE TABLE IF NOT EXISTS public.practitioner_date_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practitioner_id uuid NOT NULL
    REFERENCES public.practitioner_profiles(id) ON DELETE CASCADE,
  date date NOT NULL,
  start_time text NOT NULL, -- "HH:MM"
  end_time text NOT NULL,   -- "HH:MM", exclusive
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  -- Same guard as practitioner_availability_unique_slot: a double-fired save
  -- can't insert the same range twice.
  CONSTRAINT practitioner_date_availability_unique_slot
    UNIQUE (practitioner_id, date, start_time),
  CONSTRAINT practitioner_date_availability_range_check
    CHECK (start_time < end_time)
);

-- The booking page reads one practitioner on one date; the manage screen and
-- the discovery "available today / this week" badge read a date range. The
-- unique constraint's index (practitioner_id, date, start_time) serves both.

-- ── RLS — mirrors practitioner_availability ──────────────────────────────
--
-- Anyone can read (the booking UI needs to know when a therapist works);
-- a therapist manages only their own rows.
ALTER TABLE public.practitioner_date_availability ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "date_availability_select_public" ON public.practitioner_date_availability;
CREATE POLICY "date_availability_select_public" ON public.practitioner_date_availability
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "date_availability_insert_own" ON public.practitioner_date_availability;
CREATE POLICY "date_availability_insert_own" ON public.practitioner_date_availability
  FOR INSERT WITH CHECK (
    practitioner_id IN (SELECT id FROM public.practitioner_profiles WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "date_availability_update_own" ON public.practitioner_date_availability;
CREATE POLICY "date_availability_update_own" ON public.practitioner_date_availability
  FOR UPDATE USING (
    practitioner_id IN (SELECT id FROM public.practitioner_profiles WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "date_availability_delete_own" ON public.practitioner_date_availability;
CREATE POLICY "date_availability_delete_own" ON public.practitioner_date_availability
  FOR DELETE USING (
    practitioner_id IN (SELECT id FROM public.practitioner_profiles WHERE user_id = auth.uid())
  );
