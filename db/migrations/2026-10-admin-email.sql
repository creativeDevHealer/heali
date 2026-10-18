ALTER TABLE public.newsletter_signups
  ADD COLUMN IF NOT EXISTS unsubscribed_at timestamptz;

CREATE TABLE IF NOT EXISTS public.admin_email_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL,
  body text NOT NULL,
  locale_filter text NOT NULL DEFAULT 'all' CHECK (locale_filter IN ('all', 'he', 'en')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'completed', 'partial')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.admin_email_campaign_recipients (
  campaign_id uuid NOT NULL REFERENCES public.admin_email_campaigns(id) ON DELETE CASCADE,
  signup_id uuid NOT NULL REFERENCES public.newsletter_signups(id) ON DELETE CASCADE,
  email text NOT NULL,
  locale text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'skipped')),
  last_error text,
  sent_at timestamptz,
  PRIMARY KEY (campaign_id, signup_id)
);
CREATE INDEX IF NOT EXISTS admin_email_campaign_recipients_pending_idx
  ON public.admin_email_campaign_recipients (campaign_id, status);

ALTER TABLE public.admin_email_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_email_campaign_recipients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_email_campaigns FROM anon, authenticated;
REVOKE ALL ON public.admin_email_campaign_recipients FROM anon, authenticated;
