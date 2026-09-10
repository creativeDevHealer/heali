-- Admin panel requirements, 2026-09-10.
--
-- 1. Therapist management — "does the therapist have a protected space
--    (מרחב מוגן)". Shown on the public profile, set by admin (and by bulk import).
ALTER TABLE public.practitioner_profiles
  ADD COLUMN IF NOT EXISTS has_protected_space boolean NOT NULL DEFAULT false;

-- 2. Packages — a package can be limited to specific specialties as well as
--    treatment types. Empty means "any specialty". Purchases and gifts keep a
--    snapshot, like domain_ids, so a later catalogue edit can't change what
--    someone already holds.
ALTER TABLE public.treatment_packages
  ADD COLUMN IF NOT EXISTS specialty_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE public.patient_packages
  ADD COLUMN IF NOT EXISTS specialty_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE public.package_gifts
  ADD COLUMN IF NOT EXISTS specialty_ids uuid[] NOT NULL DEFAULT '{}';

-- 3. Financial dashboard — therapists are paid on "שוטף + X" terms: the end of
--    the month the treatment happened in, plus X days. One value for everyone,
--    editable in /admin/finance. 40 matches the "net+40" the therapist income
--    page already tells therapists.
INSERT INTO public.platform_settings (key, value, updated_at)
VALUES ('payout_terms_days', '40'::jsonb, now())
ON CONFLICT (key) DO NOTHING;
