-- Packages-track requests name their packages — client notes 2026-10-25:
-- "When inviting a practitioner / receiving a request to join the packages
-- track — it must state WHICH package the practitioner wants to join."
--
-- Runs after 2026-10-admin-payouts.sql (package_track_approved) and the
-- 2026-09 package migrations (treatment_packages.specialty_ids and
-- buyer_chooses_scope).
--
-- Idempotent: every statement can run again without touching data that a
-- previous run, a therapist or an admin has since set. The app works before
-- this runs — it reads the profile with `*` and falls back to the bare switch
-- when these columns are missing.

-- 1. The request and the approval each carry a list of treatment_packages ids.
--
--    uuid[] on the profile rather than a join table: the request belongs to the
--    one profile row the app already reads and writes whole (the package switch,
--    the track approval and the request change together, in one statement), and
--    it matches how the profile already stores domain_ids / specialty_ids. The
--    cost is no foreign key: a package deleted from the catalogue leaves a
--    stale id behind, so every reader keeps only ids still in the catalogue.
--
--    - requested_package_ids: what the therapist asked to join. Cleared when
--      they turn the package switch off — the request is withdrawn.
--    - approved_package_ids: what Heali approved, or invited them to before they
--      asked. Being on the track is still package_model_enabled AND
--      package_track_approved (lib/tracks.ts); this records what it was for.
--
--    Backfill, only in the run that creates the columns so a re-run can't undo
--    later choices: until now a request meant "every package that can reach
--    me", so existing requests and approvals are given exactly that — Heali
--    All, the buyer-chooses packages, and each specialist package whose
--    treatment types and specialties overlap the therapist's (the same rule as
--    the discovery package filter).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'practitioner_profiles'
       AND column_name = 'requested_package_ids'
  ) THEN
    ALTER TABLE public.practitioner_profiles
      ADD COLUMN requested_package_ids uuid[] NOT NULL DEFAULT '{}';

    ALTER TABLE public.practitioner_profiles
      ADD COLUMN IF NOT EXISTS approved_package_ids uuid[] NOT NULL DEFAULT '{}';

    WITH offered AS (
      SELECT p.id,
             p.package_model_enabled,
             p.package_track_approved,
             p.domain_ids || ARRAY(
               SELECT t.domain_id
                 FROM public.practitioner_treatment_types t
                WHERE t.practitioner_id = p.id
                  AND t.domain_id IS NOT NULL
             ) AS domains,
             p.specialty_ids || ARRAY(
               SELECT DISTINCT s
                 FROM public.practitioner_treatment_types t,
                      unnest(t.specialty_ids) AS s
                WHERE t.practitioner_id = p.id
             ) AS specialties
        FROM public.practitioner_profiles p
       WHERE p.package_model_enabled OR p.package_track_approved
    ),
    relevant AS (
      SELECT o.id,
             o.package_model_enabled,
             o.package_track_approved,
             COALESCE(
               array_agg(tp.id ORDER BY tp.created_at) FILTER (WHERE tp.id IS NOT NULL),
               '{}'
             ) AS package_ids
        FROM offered o
        LEFT JOIN public.treatment_packages tp
          ON tp.buyer_chooses_scope
          OR (
               (cardinality(tp.domain_ids) = 0 OR tp.domain_ids && o.domains)
           AND (cardinality(tp.specialty_ids) = 0 OR tp.specialty_ids && o.specialties)
          )
       GROUP BY o.id, o.package_model_enabled, o.package_track_approved
    )
    UPDATE public.practitioner_profiles p
       SET requested_package_ids = CASE WHEN r.package_model_enabled THEN r.package_ids ELSE '{}'::uuid[] END,
           approved_package_ids  = CASE WHEN r.package_track_approved THEN r.package_ids ELSE '{}'::uuid[] END
      FROM relevant r
     WHERE r.id = p.id;
  END IF;
END $$;

-- A run that stopped between the two columns above still gets the second.
ALTER TABLE public.practitioner_profiles
  ADD COLUMN IF NOT EXISTS approved_package_ids uuid[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.practitioner_profiles.requested_package_ids IS
  'treatment_packages the therapist asked to join on the packages track (client notes 2026-10-25)';
COMMENT ON COLUMN public.practitioner_profiles.approved_package_ids IS
  'treatment_packages Heali approved or invited the therapist to — set by admin only';

-- 2. The approved list is Heali's, like package_track_approved. A therapist
--    updates their own profile row through RLS, so without this they could
--    approve their own packages through the REST API. The request list stays
--    theirs. Admin actions use the service role, which this lets through; a new
--    row takes the default. Its own trigger rather than another column in
--    practitioner_track_columns_guard, so this migration doesn't have to
--    restate (and risk drifting from) that function.
CREATE OR REPLACE FUNCTION public.practitioner_approved_packages_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.approved_package_ids := '{}';
  ELSIF NEW.approved_package_ids IS DISTINCT FROM OLD.approved_package_ids THEN
    RAISE EXCEPTION 'approved packages are set by Heali only'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS practitioner_approved_packages_guard ON public.practitioner_profiles;
CREATE TRIGGER practitioner_approved_packages_guard
  BEFORE INSERT OR UPDATE ON public.practitioner_profiles
  FOR EACH ROW EXECUTE FUNCTION public.practitioner_approved_packages_guard();
