-- Patient discovery — therapist gender and the assistant's saved matches.
-- PRD §8.1 (matching by gender), §9.1 (the Favorites / Matched tabs) and the
-- Figma discovery filter "מיון לפי מגדר".
--
-- Idempotent: every statement can run again without touching data that a
-- previous run, or anyone since, has already set.
--
-- The app is deployed before this runs and copes without it: the gender filter
-- is ignored, the registration and import skip the gender write, and the
-- "My matches" tab stays empty (the home page falls back to top-rated).

-- 1. Therapist gender. Until now it lived only in auth.users.raw_user_meta_data,
--    which neither the public discovery query nor PostgREST can reach, so the
--    discovery gender filter was accepted and ignored. Reuses the `gender` enum
--    that patient_profiles already has (male / female / other).
--
--    Public on purpose: it is a search filter, and the public-read policy on
--    practitioner_profiles already covers every column of an approved,
--    visible profile.
ALTER TABLE public.practitioner_profiles
  ADD COLUMN IF NOT EXISTS gender public.gender;

--    Backfill from the sign-up metadata — the practitioner registration and the
--    admin CSV import both write it there. Only rows still empty, and only
--    values the enum accepts, so a re-run never overwrites a value set since.
--    Profiles created straight in the database (the seeded demo therapists)
--    have no auth metadata and stay NULL: they are simply not matched by a
--    gender filter until an admin sets one.
UPDATE public.practitioner_profiles AS p
SET gender = (u.raw_user_meta_data ->> 'gender')::public.gender
FROM auth.users AS u
WHERE u.id = p.user_id
  AND p.gender IS NULL
  AND u.raw_user_meta_data ->> 'gender' IN ('male', 'female', 'other');

-- 2. The Heali Assistant's result, kept per patient — PRD §9.1 "Matched" tab,
--    and the logged-in home page's "recommended for you" section.
--
--    One row per patient, replaced each time they finish the assistant: the
--    tab shows their latest match, not a history. `practitioner_ids` is the
--    ranked list exactly as the results screen showed it; the app re-reads
--    those profiles on every view and drops any that are no longer approved and
--    publicly visible, which is why it is an array and not a foreign-keyed
--    join table. `keywords` are the assistant words the match ran on, kept so
--    the match can be re-run or explained later.
--
--    Server-only: read and written through the service-role client after the
--    server has checked who the patient is, so no RLS policy is granted to
--    signed-in users at all.
CREATE TABLE IF NOT EXISTS public.patient_matches (
  patient_id       uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  practitioner_ids uuid[] NOT NULL DEFAULT '{}',
  keywords         text[] NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.patient_matches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_matches FROM anon, authenticated;
GRANT ALL ON public.patient_matches TO service_role;
