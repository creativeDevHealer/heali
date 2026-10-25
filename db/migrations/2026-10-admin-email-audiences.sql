-- Newsletter audiences — client notes 2026-10-25: "a regular newsletter sent
-- to specific audiences: all clients, specific clients, or specific
-- practitioners by filter — all practitioners in Tel Aviv, everyone who does
-- acupuncture, all clients from a certain city, from a certain package, who
-- purchased in a certain time" (app/(admin)/admin/email, lib/email/newsletter-audiences.ts).
--
-- Until now a campaign could only go to newsletter_signups (the homepage form),
-- and its recipient rows are keyed by signup. Patients and therapists are
-- `users` rows, so they get a recipient table of their own beside it, and the
-- campaign records which audience and filters it was sent to.
--
-- Requires db/migrations/2026-10-admin-email.sql. Idempotent: safe to run more
-- than once. The code works before it has run — newsletters to subscribers go
-- out exactly as before, the admin screen still counts patient and therapist
-- audiences, and sending to them reports that this migration is needed.
--
-- The editable automatic emails need nothing here: their copy lives in
-- platform_settings under the existing 'managed_lifecycle_email_copy' key.

-- ── Which audience a campaign went to ─────────────────────────────────────
--
-- 'subscribers' is the newsletter list; 'patients' and 'practitioners' are
-- accounts. `audience_filter` keeps the filters the admin chose (city, package,
-- purchase dates, treatment type), for the campaign list and for the record.

ALTER TABLE public.admin_email_campaigns
  ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'subscribers';
ALTER TABLE public.admin_email_campaigns
  ADD COLUMN IF NOT EXISTS audience_filter jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'admin_email_campaigns_audience_check'
      AND conrelid = 'public.admin_email_campaigns'::regclass
  ) THEN
    ALTER TABLE public.admin_email_campaigns
      ADD CONSTRAINT admin_email_campaigns_audience_check
      CHECK (audience IN ('subscribers', 'patients', 'practitioners'));
  END IF;
END $$;

-- ── Account recipients ────────────────────────────────────────────────────
--
-- One row per account per campaign, the same life cycle as the subscriber rows
-- (pending → processing → sent | failed | skipped). The dispatcher re-checks
-- the account's marketing opt-out and block at send time, so someone who
-- unsubscribes after the campaign was queued is skipped.

CREATE TABLE IF NOT EXISTS public.admin_email_campaign_user_recipients (
  campaign_id uuid NOT NULL REFERENCES public.admin_email_campaigns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  locale text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'skipped')),
  last_error text,
  sent_at timestamptz,
  PRIMARY KEY (campaign_id, user_id)
);
CREATE INDEX IF NOT EXISTS admin_email_campaign_user_recipients_pending_idx
  ON public.admin_email_campaign_user_recipients (campaign_id, status);

ALTER TABLE public.admin_email_campaign_user_recipients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_email_campaign_user_recipients FROM anon, authenticated;

-- ── Audience lookups ──────────────────────────────────────────────────────
--
-- "Who purchased package X between these dates" and "who booked treatment
-- type Y" — the two filters that read the big tables.

CREATE INDEX IF NOT EXISTS patient_packages_package_created_idx
  ON public.patient_packages (package_id, created_at);
CREATE INDEX IF NOT EXISTS bookings_domain_patient_idx
  ON public.bookings (domain_id, patient_id);
