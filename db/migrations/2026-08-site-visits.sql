-- Daily visit metrics for the admin analytics dashboard — therapist note #81
-- ("Line chart: unique daily visitors, split by therapists vs. patients.
--  Responds to date filter (one point per day)").
--
-- Google Analytics already counts pageviews, but it cannot answer this question:
-- GA has no idea which visitor is a therapist and which is a patient, and admin
-- needs the split inside the same filtered dashboard as GMV and the funnels.
-- So the split is recorded here, next to the data it is compared against.
--
-- One row per (browser, day) — not per pageview. That is what makes a plain
-- COUNT the "unique daily visitors" figure the note asks for, with no
-- de-duplication needed at read time.

CREATE TABLE IF NOT EXISTS public.site_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Opaque per-browser id from a first-party cookie. Never a user id, so the
  -- row still works for signed-out traffic and carries nothing identifying.
  visitor_id text NOT NULL,
  visited_on date NOT NULL,
  -- 'practitioner' | 'patient' | 'guest'. Anyone signed out is a guest; admins
  -- are not counted at all (see the route) so internal traffic cannot inflate
  -- the numbers.
  audience text NOT NULL,
  -- Present only once the visitor signs in. SET NULL on delete so a removed
  -- account does not erase the historical visit count.
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  UNIQUE (visitor_id, visited_on)
);

-- The dashboard reads a date range and groups by day.
CREATE INDEX IF NOT EXISTS site_visits_day_audience_idx
  ON public.site_visits (visited_on, audience);

-- Writes come from the route handler using the service role, and reads from the
-- admin analytics action which also uses the service role. No anon or
-- authenticated client ever touches this table, so RLS with no policy is the
-- correct posture: it denies everyone except the service role.
ALTER TABLE public.site_visits ENABLE ROW LEVEL SECURITY;

-- RLS alone is not enough. A new table inherits Supabase's default
-- GRANT ALL to anon/authenticated, and TRUNCATE is NOT subject to RLS — so a
-- policy-less table can still be emptied by anyone holding the anon grant.
-- Same lockdown the project applies to its other service-role-only tables
-- (see 2026-06-rls-residuals.sql).
REVOKE ALL ON public.site_visits FROM anon, authenticated;
GRANT ALL ON public.site_visits TO service_role;
