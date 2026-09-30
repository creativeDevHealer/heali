-- Packages, 2026-10 — client notes 2026-09-28 (§2, §3) and the Terms of Use of
-- 16.09.2026 (§8.5, §8.6, §9) with the Privacy Policy (§2.2, §17).
--
-- Everything here is IF NOT EXISTS / idempotent, so running it twice is a no-op.
--
-- 1. A minimum number of sessions, and the buyer chooses the count.
--
--    The client's 2026-09-14 answer (db/migrations/2026-09-package-choice.sql)
--    was "no minimum; the buyer doesn't choose — a package is sold with exactly
--    the sessions the admin set". The notes of 2026-09-28 are newer and reverse
--    it: the admin sets a MINIMUM and the buyer picks any count from it up, at
--    count × price_per_treatment. Existing packages keep selling their current
--    size as the minimum, so nothing gets cheaper overnight.
--
--    `num_treatments` stays (it is NOT NULL and several screens read it as the
--    package's headline size); the admin form keeps it equal to the minimum.
ALTER TABLE public.treatment_packages
  ADD COLUMN IF NOT EXISTS min_sessions integer;

UPDATE public.treatment_packages
   SET min_sessions = num_treatments
 WHERE min_sessions IS NULL;

ALTER TABLE public.treatment_packages ALTER COLUMN min_sessions SET DEFAULT 1;
ALTER TABLE public.treatment_packages ALTER COLUMN min_sessions SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'treatment_packages_min_sessions_positive'
  ) THEN
    ALTER TABLE public.treatment_packages
      ADD CONSTRAINT treatment_packages_min_sessions_positive CHECK (min_sessions >= 1);
  END IF;
END $$;

-- 2. What was paid, and by which payment — the refund (Terms §8.6) goes back to
--    the ORIGINAL payer's payment method.
--
--    `amount_paid` is recorded at purchase (count × price). Rows bought before
--    this migration have it null, and readers fall back to
--    total_sessions × price_per_session, which is what they were sold at.
--    `payment_transaction_id` is the CardCom transaction to refund; it stays
--    null until package purchases are charged through CardCom, and a null here
--    means the refund is made by hand.
--
--    A gift's money belongs to the gift row (the buyer paid), not to the
--    recipient's patient_packages row.
ALTER TABLE public.patient_packages
  ADD COLUMN IF NOT EXISTS amount_paid numeric(10,2),
  ADD COLUMN IF NOT EXISTS payment_transaction_id text,
  -- Set when the package is cancelled and refunded (Terms §9). The row stays,
  -- with remaining_sessions 0, so the history still reads.
  ADD COLUMN IF NOT EXISTS canceled_at timestamptz;

ALTER TABLE public.package_gifts
  ADD COLUMN IF NOT EXISTS amount_paid numeric(10,2),
  ADD COLUMN IF NOT EXISTS payment_transaction_id text,
  -- An unclaimed gift the buyer cancelled: its claim link stops working.
  ADD COLUMN IF NOT EXISTS canceled_at timestamptz;

-- 3. Package conversion (client notes 2026-09-28 §3).
--
--    A patient turns the sessions left in one package into another catalogue
--    package, value for value: value = remaining × the old price per session,
--    new sessions = floor(value / the new price), and whatever is left over
--    becomes wallet credit. The old row drops to 0 and stays for history; the
--    new one is a patient_packages row with source 'conversion'. This table is
--    the record that ties them together and drives the wallet's ledger.
CREATE TABLE IF NOT EXISTS public.package_conversions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  from_package_id uuid REFERENCES public.patient_packages(id) ON DELETE SET NULL,
  to_package_id uuid REFERENCES public.patient_packages(id) ON DELETE SET NULL,
  -- Sessions taken out of the old package, and what they were worth.
  sessions_from integer NOT NULL,
  value numeric(10,2) NOT NULL,
  -- Sessions put into the new package.
  sessions_to integer NOT NULL,
  -- The value that didn't make a whole session, credited to the wallet.
  credit_amount numeric(10,2) NOT NULL DEFAULT 0,
  credit_id uuid REFERENCES public.credits(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS package_conversions_patient_idx
  ON public.package_conversions (patient_id);
-- A package can be converted away only once — its balance goes to 0.
CREATE UNIQUE INDEX IF NOT EXISTS package_conversions_from_key
  ON public.package_conversions (from_package_id) WHERE from_package_id IS NOT NULL;

-- 4. Family members (Terms §8.5, Privacy §2.2 and §17).
--
--    The holder authorises a family member by name and email. Whoever signs in
--    with that address (a new account or an existing one) sees the package in
--    their wallet and can book with it; the session comes out of the holder's
--    package while the booking stays in the member's name. The holder can
--    revoke, and a revoked row stays so the history of who could use it stands.
--
--    `consent_confirmed_at` records the holder's declaration (Privacy §17.1)
--    that they may share the member's details and have told them.
CREATE TABLE IF NOT EXISTS public.package_family_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_package_id uuid NOT NULL REFERENCES public.patient_packages(id) ON DELETE CASCADE,
  holder_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  member_name text NOT NULL,
  -- Stored lowercase; matched against the signed-in account's address.
  member_email text NOT NULL,
  consent_confirmed_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One active authorisation per package and address.
CREATE UNIQUE INDEX IF NOT EXISTS package_family_members_active_key
  ON public.package_family_members (patient_package_id, member_email)
  WHERE revoked_at IS NULL;
-- "Which packages are shared with me" — read on every wallet and booking load.
CREATE INDEX IF NOT EXISTS package_family_members_email_idx
  ON public.package_family_members (member_email)
  WHERE revoked_at IS NULL;

-- 5. Package cancellation and refund (Terms §8.6, §9).
--
--    The buyer, or a gift recipient, may ask to cancel within 14 days of the
--    purchase. The refund is what was paid, less every session already used
--    (bookings on the package that weren't cancelled — a late cancellation
--    counts as used) at max(₪350, that session's regular price), less the
--    cancellation fee below. The request waits for an admin on
--    /admin/refund-requests; on approval the package goes to 0 and is marked
--    cancelled, family shares are revoked, and the money goes back to the
--    original payer — a CardCom refund when there is a transaction to reverse,
--    otherwise flagged for a manual refund.
--
--    The figures are recorded at request time and recomputed on approval (a
--    session may have been used in between); the approved row holds the final
--    ones.
CREATE TABLE IF NOT EXISTS public.package_cancellation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The package being cancelled. Null only for a gift nobody has claimed yet.
  patient_package_id uuid REFERENCES public.patient_packages(id) ON DELETE SET NULL,
  -- Set when the package was a gift, claimed or not.
  package_gift_id uuid REFERENCES public.package_gifts(id) ON DELETE SET NULL,
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- Who paid: an account, or a guest gift buyer's name and address.
  payer_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  payer_name text,
  payer_email text,
  package_name text NOT NULL,
  purchased_at timestamptz NOT NULL,
  amount_paid numeric(10,2) NOT NULL,
  used_sessions integer NOT NULL DEFAULT 0,
  used_value numeric(10,2) NOT NULL DEFAULT 0,
  cancellation_fee numeric(10,2) NOT NULL DEFAULT 0,
  refund_amount numeric(10,2) NOT NULL,
  -- Sessions still in the package when it was cancelled (set on approval).
  sessions_canceled integer,
  reason text,
  status refund_request_status NOT NULL DEFAULT 'pending',
  -- 'cardcom' — refunded to the card automatically; 'manual' — the team
  -- refunds the original payment by hand and marks it done.
  refund_method text,
  refund_transaction_id text,
  refunded_at timestamptz,
  admin_notes text,
  resolved_by_admin_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT package_cancellation_requests_target
    CHECK (patient_package_id IS NOT NULL OR package_gift_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS package_cancellation_requests_status_idx
  ON public.package_cancellation_requests (status, created_at DESC);
-- One open request per package and per gift — the buyer and the recipient of a
-- gift can't both queue one.
CREATE UNIQUE INDEX IF NOT EXISTS package_cancellation_requests_pending_package_key
  ON public.package_cancellation_requests (patient_package_id)
  WHERE status = 'pending' AND patient_package_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS package_cancellation_requests_pending_gift_key
  ON public.package_cancellation_requests (package_gift_id)
  WHERE status = 'pending' AND package_gift_id IS NOT NULL;

-- The cancellation fee (Terms §9.5), in shekels. 0 until the admin sets one
-- in /admin/finance.
INSERT INTO public.platform_settings (key, value, updated_at)
VALUES ('package_cancellation_fee', '0'::jsonb, now())
ON CONFLICT (key) DO NOTHING;

-- The three new tables are reached only through server actions using the
-- service role, and each holds one person's purchases or their family's
-- details. RLS on with no policy denies anon and authenticated outright;
-- TRUNCATE ignores RLS, so the grants say so too (same lockdown as
-- patient_packages in 2026-08-patient-packages-drift.sql).
ALTER TABLE public.package_conversions           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_family_members        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_cancellation_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.package_conversions           FROM anon, authenticated;
REVOKE ALL ON public.package_family_members        FROM anon, authenticated;
REVOKE ALL ON public.package_cancellation_requests FROM anon, authenticated;
GRANT ALL ON public.package_conversions           TO service_role;
GRANT ALL ON public.package_family_members        TO service_role;
GRANT ALL ON public.package_cancellation_requests TO service_role;
