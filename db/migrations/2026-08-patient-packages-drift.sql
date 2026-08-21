-- Records two tables that exist in the deployed database but had no migration
-- and no Drizzle definition: `patient_packages` and `package_gifts`.
--
-- Six code paths already read and write them (the packages page, the gift claim
-- flow, and the booking flow's package deduction), so they were created
-- out-of-band. That drift means a fresh environment built from this folder
-- would come up missing them and those paths would fail at runtime.
--
-- Everything here is IF NOT EXISTS and matches the deployed shape exactly, so
-- running it against the live database is a no-op.

CREATE TABLE IF NOT EXISTS public.patient_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- Null once the catalogue row is deleted; the snapshot columns still stand.
  package_id uuid REFERENCES public.treatment_packages(id) ON DELETE SET NULL,
  -- Snapshots taken at purchase. Renaming or repricing a package in admin must
  -- not change what someone already holds.
  package_name text NOT NULL,
  domain_ids uuid[] NOT NULL DEFAULT '{}',
  total_sessions integer NOT NULL,
  -- The treatments balance the wallet shows and the booking flow decrements.
  remaining_sessions integer NOT NULL,
  price_per_session numeric(10,2) NOT NULL,
  -- "purchase" | "gift" | "org"
  source text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

-- The wallet and the booking flow both read "my packages with sessions left".
CREATE INDEX IF NOT EXISTS patient_packages_patient_idx
  ON public.patient_packages (patient_id, remaining_sessions);

CREATE TABLE IF NOT EXISTS public.package_gifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  package_id uuid REFERENCES public.treatment_packages(id) ON DELETE SET NULL,
  package_name text NOT NULL,
  domain_ids uuid[] NOT NULL DEFAULT '{}',
  sessions integer NOT NULL,
  price_per_session numeric(10,2) NOT NULL,
  recipient_name text NOT NULL,
  delivery_method text NOT NULL,
  recipient_contact text NOT NULL,
  send_on date,
  sent_at timestamp with time zone,
  personal_message text,
  claim_token uuid NOT NULL,
  claimed_at timestamp with time zone,
  claimed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  patient_package_id uuid REFERENCES public.patient_packages(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

-- The claim link looks a gift up by its token, and it must be single-use.
CREATE UNIQUE INDEX IF NOT EXISTS package_gifts_claim_token_key
  ON public.package_gifts (claim_token);
-- The scheduled dispatcher scans for gifts due to go out.
CREATE INDEX IF NOT EXISTS package_gifts_due_idx
  ON public.package_gifts (send_on) WHERE sent_at IS NULL;

-- Both tables are reached only through server actions and background jobs using
-- the service role, and both hold one person's purchases. RLS on with no policy
-- denies anon and authenticated outright; TRUNCATE ignores RLS, so the grants
-- have to say so too (same lockdown as practitioner_bank_details).
ALTER TABLE public.patient_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_gifts   ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.patient_packages FROM anon, authenticated;
REVOKE ALL ON public.package_gifts    FROM anon, authenticated;
GRANT ALL ON public.patient_packages TO service_role;
GRANT ALL ON public.package_gifts    TO service_role;
