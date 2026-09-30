-- Content, moderation and newsletter, 2026-10.
--
-- 1. Article revisions — PRD §11.2 ("all published content requires admin
--    approval for later changes").
-- 2. Therapist suspension — Therapist Agreement §18.2.
-- 3. Newsletter signups — Figma §6.9 (the homepage form used to drop the address).
-- 4. Admin audit log — every moderation action on therapists, articles and
--    reviews, with who did it.
--
-- Idempotent and additive — safe to re-run. It is applied after the deploy, so
-- the code treats every object below as optional until it exists: a missing
-- column or table degrades to the previous behaviour, never to an error page.

-- ── 1. Article revisions ────────────────────────────────────────────────────
--
-- An edit to an APPROVED article is held here, as
--   { title, content, category_id, background_image_url, submitted_at }
-- while the approved text stays live. The admin approves it (it is copied onto
-- the row and cleared) or rejects it (it is cleared and the live text stays).
-- Edits to an article that isn't live yet are written straight to the row and
-- send it back to 'submitted', as before.
ALTER TABLE public.articles
  ADD COLUMN IF NOT EXISTS pending_revision jsonb;

-- Authors now edit through a server action (author check, then the service
-- role). The old policy also had no WITH CHECK, so an author could set their
-- own submitted article to 'approved' through the REST API — close that.
DROP POLICY IF EXISTS articles_update_own ON public.articles;
-- Identical to the policy in 2026-10-security.sql (which also checks the
-- article is filed under the author's own profile), so whichever of the two
-- runs last leaves the same, stricter rule in place.
CREATE POLICY articles_update_own ON public.articles
  FOR UPDATE
  USING (author_id = auth.uid() AND status IN ('draft', 'submitted'))
  WITH CHECK (
    author_id = auth.uid()
    AND status IN ('draft', 'submitted')
    AND (
      practitioner_id IS NULL
      OR practitioner_id IN (SELECT id FROM public.practitioner_profiles WHERE user_id = auth.uid())
    )
  );

-- ── 2. Therapist suspension (Agreement §18.2) ───────────────────────────────
--
-- Suspended: hidden from the site and unable to receive bookings, but still able
-- to log in (unlike "removed", which is users.is_blocked). Set by admin only.
ALTER TABLE public.practitioner_profiles
  ADD COLUMN IF NOT EXISTS suspended_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS suspension_reason text;

-- A therapist updates their own profile row through RLS, so without this they
-- could lift their own suspension, or republish themselves, through the REST
-- API. Whoever writes the row, a suspended profile is never public: that also
-- covers an admin approving or restoring someone who is still suspended.
CREATE OR REPLACE FUNCTION public.practitioner_suspension_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.suspended_at := NULL;
      NEW.suspension_reason := NULL;
    ELSIF NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
          OR NEW.suspension_reason IS DISTINCT FROM OLD.suspension_reason THEN
      RAISE EXCEPTION 'practitioner suspension is set by Heali only'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.suspended_at IS NOT NULL THEN
    NEW.is_publicly_visible := false;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS practitioner_suspension_guard ON public.practitioner_profiles;
CREATE TRIGGER practitioner_suspension_guard
  BEFORE INSERT OR UPDATE ON public.practitioner_profiles
  FOR EACH ROW EXECUTE FUNCTION public.practitioner_suspension_guard();

-- ── 3. Newsletter signups (Figma §6.9) ──────────────────────────────────────
--
-- One row per address, stored lowercased so the unique key dedupes "A@x.com"
-- and "a@x.com". Submitting the form is the opt-in; `created_at` is when it was
-- given. The address is also sent to the CRM (lib/crm/gohighlevel.ts), which is
-- where the marketing team sends from and where unsubscribes are handled.
CREATE TABLE IF NOT EXISTS public.newsletter_signups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE
    CHECK (email = lower(btrim(email)) AND char_length(email) BETWEEN 3 AND 320),
  -- The UI language at signup, so the CRM can mail them in it.
  locale text NOT NULL DEFAULT 'he',
  -- Which form it came from ('homepage' today).
  source text NOT NULL DEFAULT 'homepage',
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.newsletter_signups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsletter_signups FROM anon, authenticated;
GRANT ALL ON public.newsletter_signups TO service_role;

-- ── 4. Admin audit log ──────────────────────────────────────────────────────
--
-- Append-only, one row per admin action: approve / reject / suspend / delete a
-- therapist, moderate an article or a review. `entity_id` has no foreign key on
-- purpose — the record of a deletion has to outlive the deleted row — so
-- `details` carries whatever is needed to read it later (a name, the text
-- before an edit). Written and read only by the service role.
CREATE TABLE IF NOT EXISTS public.admin_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- 'practitioner' | 'article' | 'review'
  entity_type text NOT NULL,
  entity_id uuid,
  -- e.g. 'approve', 'reject', 'suspend', 'unsuspend', 'delete', 'edit'
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_audit_log_entity_idx
  ON public.admin_audit_log (entity_type, entity_id, created_at DESC);

ALTER TABLE public.admin_audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_audit_log FROM anon, authenticated;
GRANT ALL ON public.admin_audit_log TO service_role;
