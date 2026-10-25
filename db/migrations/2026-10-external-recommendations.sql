-- External recommendation screenshots, 2026-10 (client notes 2026-10-25).
--
-- "My reviews" is empty for a new therapist. They may now upload up to ten
-- screenshots of recommendations received elsewhere (Google, Facebook,
-- WhatsApp…), so they join the site with some social proof. Each one waits as
-- 'pending' until an admin approves it in /admin/reviews; only 'approved' rows
-- appear on the public profile, in their own gallery apart from the verified
-- Heali reviews. They never feed practitioner_profiles.average_rating or
-- total_reviews — those stay Heali reviews only.
--
-- The images live in the PRIVATE storage bucket "external-recommendations"
-- (scripts/create-storage-buckets.mjs) at "<owner-user-id>/<timestamp>.<ext>";
-- image_path stores that path, never a URL. Display sites sign short-lived URLs
-- with the service role (lib/external-recommendations/server.ts).
--
-- The app reads and writes through the service role after its own auth checks;
-- the policies below are the floor for anything that talks to PostgREST
-- directly: a therapist manages their own rows (but can't approve them), the
-- public reads approved rows only, an admin everything.
--
-- Idempotent and additive — safe to re-run. Nothing existing is altered; until
-- this has run the code treats the missing table as "feature not there yet"
-- (the upload section and the profile gallery stay hidden).

CREATE TABLE IF NOT EXISTS public.practitioner_external_recommendations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practitioner_id uuid NOT NULL REFERENCES public.practitioner_profiles(id) ON DELETE CASCADE,
  -- Storage path in the external-recommendations bucket.
  image_path text NOT NULL CHECK (char_length(image_path) BETWEEN 1 AND 300),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

-- The profile reads a therapist's approved rows; "My reviews" reads all of one
-- therapist's; the admin tab reads by status.
CREATE INDEX IF NOT EXISTS practitioner_external_recommendations_practitioner_idx
  ON public.practitioner_external_recommendations (practitioner_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS practitioner_external_recommendations_status_created_idx
  ON public.practitioner_external_recommendations (status, created_at);

-- ── At most ten per therapist ──────────────────────────────────────────────
-- The upload route checks the count first; this is the backstop for two
-- uploads racing (the advisory lock serialises inserts per therapist). Every
-- row counts, rejected ones too — deleting one frees its place. The route
-- recognises the message by "external_recommendations_limit".
CREATE OR REPLACE FUNCTION public.practitioner_external_recommendations_limit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('external_recommendations:' || NEW.practitioner_id::text));
  IF (SELECT count(*) FROM public.practitioner_external_recommendations
       WHERE practitioner_id = NEW.practitioner_id) >= 10 THEN
    RAISE EXCEPTION 'external_recommendations_limit: at most 10 per practitioner'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS practitioner_external_recommendations_limit
  ON public.practitioner_external_recommendations;
CREATE TRIGGER practitioner_external_recommendations_limit
  BEFORE INSERT ON public.practitioner_external_recommendations
  FOR EACH ROW EXECUTE FUNCTION public.practitioner_external_recommendations_limit();

-- ── RLS ────────────────────────────────────────────────────────────────────
ALTER TABLE public.practitioner_external_recommendations ENABLE ROW LEVEL SECURITY;

-- Column-level grants: a therapist inserts only the practitioner and the path
-- (status falls to its 'pending' default) and never updates — approval is the
-- admin's, through the service role.
REVOKE ALL ON public.practitioner_external_recommendations FROM anon, authenticated;
GRANT SELECT ON public.practitioner_external_recommendations TO anon, authenticated;
GRANT INSERT (practitioner_id, image_path) ON public.practitioner_external_recommendations TO authenticated;
GRANT DELETE ON public.practitioner_external_recommendations TO authenticated;
GRANT ALL ON public.practitioner_external_recommendations TO service_role;

-- Anyone, signed in or not, sees approved screenshots (the public profile).
DROP POLICY IF EXISTS per_select_approved ON public.practitioner_external_recommendations;
CREATE POLICY per_select_approved ON public.practitioner_external_recommendations FOR SELECT
  USING (status = 'approved');

-- A therapist sees, adds and deletes their own, whatever the status.
DROP POLICY IF EXISTS per_select_own ON public.practitioner_external_recommendations;
CREATE POLICY per_select_own ON public.practitioner_external_recommendations FOR SELECT
  USING (practitioner_id IN (SELECT id FROM public.practitioner_profiles WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS per_insert_own ON public.practitioner_external_recommendations;
CREATE POLICY per_insert_own ON public.practitioner_external_recommendations FOR INSERT
  WITH CHECK (
    status = 'pending'
    AND practitioner_id IN (SELECT id FROM public.practitioner_profiles WHERE user_id = auth.uid())
  );
DROP POLICY IF EXISTS per_delete_own ON public.practitioner_external_recommendations;
CREATE POLICY per_delete_own ON public.practitioner_external_recommendations FOR DELETE
  USING (practitioner_id IN (SELECT id FROM public.practitioner_profiles WHERE user_id = auth.uid()));

-- Admin: everything.
DROP POLICY IF EXISTS per_admin_all ON public.practitioner_external_recommendations;
CREATE POLICY per_admin_all ON public.practitioner_external_recommendations FOR ALL
  USING (public.is_admin()) WITH CHECK (public.is_admin());
