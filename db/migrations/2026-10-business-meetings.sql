-- Heali for Business intro-meeting requests, 2026-10 (client notes 2026-10-19).
--
-- The business landing page gained a "תיאום פגישת היכרות" button next to
-- "open an organisation account". Each request is kept here, sent to the CRM
-- (GoHighLevel) and announced to the admins by bell and email. The admin B2B
-- analytics screen counts and lists them.
--
-- Idempotent and additive — safe to re-run. It is applied after the deploy, so
-- the code treats the table as optional: before it exists a request still
-- reaches the CRM and the admins, it just isn't stored.

CREATE TABLE IF NOT EXISTS public.business_meeting_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL CHECK (char_length(full_name) BETWEEN 1 AND 120),
  company_name text NOT NULL CHECK (char_length(company_name) BETWEEN 1 AND 160),
  email text NOT NULL
    CHECK (email = lower(btrim(email)) AND char_length(email) BETWEEN 3 AND 320),
  phone text NOT NULL CHECK (char_length(phone) BETWEEN 7 AND 30),
  -- One of the ranges the form offers: '1-50' | '51-200' | '201-1000' | '1000+'.
  team_size text NOT NULL,
  message text CHECK (message IS NULL OR char_length(message) <= 1000),
  -- The UI language at the time, so the team follows up in it.
  locale text NOT NULL DEFAULT 'he',
  -- Set when someone signed in sent it; requests are mostly anonymous.
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS business_meeting_requests_created_idx
  ON public.business_meeting_requests (created_at DESC);

-- Written by the server action and read by the admin screen, both with the
-- service role. Nobody reads or writes it through the REST API.
ALTER TABLE public.business_meeting_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_meeting_requests FROM anon, authenticated;
GRANT ALL ON public.business_meeting_requests TO service_role;
