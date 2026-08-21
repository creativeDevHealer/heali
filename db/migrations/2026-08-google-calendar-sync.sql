-- Google Calendar sync for therapists — therapist note #35
-- ("Add a Google Calendar sync option to the screen — so the therapist's
--  availability updates automatically based on their personal calendar").
--
-- Two tables: the OAuth connection, and the busy times pulled from it.

-- ── The connection ───────────────────────────────────────────────────────
--
-- One Google account per therapist. Holds OAuth tokens, so it is service-role
-- only: RLS is enabled with NO policies, which denies anon and authenticated
-- outright. Every read and write goes through a server action or a background
-- job using the service key — the same posture as practitioner bank details.
CREATE TABLE IF NOT EXISTS public.practitioner_calendar_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practitioner_id uuid NOT NULL UNIQUE
    REFERENCES public.practitioner_profiles(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'google',
  -- Shown back to the therapist so they can see which account is linked.
  account_email text,
  access_token text NOT NULL,
  -- Google only returns a refresh token on the first consent, so this can be
  -- null on a re-link; the code asks for prompt=consent to avoid that.
  refresh_token text,
  access_token_expires_at timestamp with time zone,
  -- Which calendars to read. Empty means the account's primary calendar.
  calendar_ids text[] NOT NULL DEFAULT '{}',
  sync_enabled boolean NOT NULL DEFAULT true,
  last_synced_at timestamp with time zone,
  -- Last failure, surfaced in the UI so a revoked grant is visible rather than
  -- silently producing an empty busy list (which would read as "free").
  last_error text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.practitioner_calendar_connections ENABLE ROW LEVEL SECURITY;

-- RLS alone is not enough for a table holding refresh tokens: a new table
-- inherits Supabase's default GRANT ALL to anon/authenticated, and TRUNCATE
-- bypasses RLS entirely. Locked down the same way as practitioner_bank_details.
REVOKE ALL ON public.practitioner_calendar_connections FROM anon, authenticated;
GRANT ALL ON public.practitioner_calendar_connections TO service_role;

-- ── The busy times ───────────────────────────────────────────────────────
--
-- Stored as local wall-clock date + HH:MM, deliberately NOT as instants: the
-- whole availability model in this app is wall-clock strings
-- (practitioner_availability.start_time, bookings.scheduled_time), and mixing
-- the two representations is how off-by-an-hour bugs get in. Conversion from
-- Google's UTC instants to Israel local time happens once, at sync time.
--
-- An interval crossing midnight is split into one row per day, so a day's
-- lookup never has to consider its neighbours.
CREATE TABLE IF NOT EXISTS public.practitioner_busy_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practitioner_id uuid NOT NULL
    REFERENCES public.practitioner_profiles(id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'google',
  busy_date date NOT NULL,
  start_time text NOT NULL, -- "HH:MM"
  end_time text NOT NULL,   -- "HH:MM", exclusive
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

-- The booking page reads one practitioner over a date range.
CREATE INDEX IF NOT EXISTS practitioner_busy_windows_lookup_idx
  ON public.practitioner_busy_windows (practitioner_id, busy_date);

-- Patients need to see these to know a slot is taken, and they are not
-- sensitive: a busy window carries no title, attendees or description, only
-- "this half hour is not free". Same visibility as availability_blocks.
ALTER TABLE public.practitioner_busy_windows ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "busy_windows_select_public" ON public.practitioner_busy_windows;
CREATE POLICY "busy_windows_select_public" ON public.practitioner_busy_windows
  FOR SELECT USING (true);

-- Writes are sync-only: the job replaces the horizon wholesale using the
-- service key. No insert/update/delete policy exists, so nobody else can —
-- but the grants have to say so too, since TRUNCATE ignores RLS policies.
-- Read access is re-granted because patients genuinely need it.
REVOKE ALL ON public.practitioner_busy_windows FROM anon, authenticated;
GRANT SELECT ON public.practitioner_busy_windows TO anon, authenticated;
GRANT ALL ON public.practitioner_busy_windows TO service_role;
