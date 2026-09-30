-- Site features, 2026-10 — map view, homepage testimonials.
--
-- Three new tables, all service-role only (RLS on, no policies, anon and
-- authenticated revoked — same posture as site_visits, see
-- 2026-08-site-visits.sql). Every read and write goes through a server action
-- using the service role, so no browser client ever touches them.
--
-- Idempotent and additive — safe to re-run. Nothing existing is altered, so the
-- app keeps working unchanged until this has run; the code treats a missing
-- table as "no data yet".

-- ── 1. Clinic coordinates (QA report 2026-09-28 §4 — map view) ─────────────
--
-- practitioner_profiles.clinic_addresses is a text[] of "city - street"
-- strings. The coordinates Google Places returns when a therapist picks an
-- address are kept here, one row per address, keyed by the exact string stored
-- in clinic_addresses. An address that no longer appears there (edited by
-- admin, say) is simply ignored by the map, which then falls back to the
-- geocoded centre of that clinic's city — so a stale row can never put a pin
-- in the wrong place.
CREATE TABLE IF NOT EXISTS public.practitioner_clinic_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practitioner_id uuid NOT NULL REFERENCES public.practitioner_profiles(id) ON DELETE CASCADE,
  -- Exactly as written to practitioner_profiles.clinic_addresses.
  address text NOT NULL,
  city text NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  -- 'places' = picked from Google Places at registration.
  source text NOT NULL DEFAULT 'places',
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  UNIQUE (practitioner_id, address)
);

ALTER TABLE public.practitioner_clinic_locations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.practitioner_clinic_locations FROM anon, authenticated;
GRANT ALL ON public.practitioner_clinic_locations TO service_role;

-- ── 2. Geocoding cache (city centres for the radius filter and the map) ───
--
-- Cities are geocoded server-side with the Google Geocoding API the first time
-- they are needed and remembered here, so each city costs one API call ever —
-- not one per search. `status` is 'ok' or 'zero_results'; a zero result is
-- cached too (and retried after a while by the code) so an unknown name isn't
-- looked up on every request. Transient API errors are never cached.
CREATE TABLE IF NOT EXISTS public.geocode_cache (
  -- Normalised lookup key, e.g. "city:תל אביב".
  query text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('ok', 'zero_results')),
  lat double precision,
  lng double precision,
  formatted_address text,
  place_id text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CHECK (status <> 'ok' OR (lat IS NOT NULL AND lng IS NOT NULL))
);

ALTER TABLE public.geocode_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.geocode_cache FROM anon, authenticated;
GRANT ALL ON public.geocode_cache TO service_role;

-- ── 3. Site testimonials (client notes 2026-09-28 §3) ──────────────────────
--
-- At the end of the post-treatment survey the patient is asked for a short
-- testimonial about Heali for the website. It waits as 'pending' until an admin
-- approves it in /admin/reviews → Testimonials; only 'approved' rows appear on
-- the homepage. Not practitioner_client_references: that table is the
-- therapist's onboarding upload (file + client phone), a different thing.
--
-- Deleting the patient deletes their testimonial (their words, their consent).
-- One per booking, so a double submit can't create two.
CREATE TABLE IF NOT EXISTS public.site_testimonials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  booking_id uuid UNIQUE REFERENCES public.bookings(id) ON DELETE SET NULL,
  -- The name shown on the site — the patient's own choice, a first name.
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 40),
  body text NOT NULL CHECK (char_length(body) BETWEEN 10 AND 600),
  -- The UI language it was written in.
  locale text NOT NULL DEFAULT 'he',
  -- Publishing needs the patient's explicit consent; recorded with its time.
  consent_to_publish boolean NOT NULL CHECK (consent_to_publish),
  consented_at timestamp with time zone NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

-- The homepage reads the latest approved; the admin tab reads by status.
CREATE INDEX IF NOT EXISTS site_testimonials_status_created_idx
  ON public.site_testimonials (status, created_at DESC);
CREATE INDEX IF NOT EXISTS site_testimonials_user_idx
  ON public.site_testimonials (user_id);

ALTER TABLE public.site_testimonials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_testimonials FROM anon, authenticated;
GRANT ALL ON public.site_testimonials TO service_role;
