-- Package purchases through CardCom — client notes, 2026-09-17: "connect
-- CardCom now, so the full purchase flow, invoice and everything can be
-- reviewed".
--
-- Until now a package (or a gift) was granted the moment the buyer confirmed;
-- the charge was the outstanding integration. With CARDCOM_ENABLED=true the
-- validated purchase now waits here while the buyer is on CardCom's page, and
-- the patient_packages / package_gifts row is created only once CardCom
-- confirms the charge (lib/payments/package-payments.ts). Keeping unpaid
-- checkouts out of those two tables means nothing that counts sold packages or
-- wallet balances has to learn about unpaid rows.
--
-- `payload` is the purchase exactly as the server action validated it (buyer,
-- catalogue row, scope, session count, gift details). A row that is `paid`
-- with no `result_id` was charged but could not be created — the payload and
-- the transaction are here for an admin to finish it or refund it.

CREATE TABLE IF NOT EXISTS public.package_checkouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 'self' (a package for the buyer) | 'gift'
  kind text NOT NULL CHECK (kind IN ('self', 'gift')),
  -- Null for a guest gift: gifting doesn't require an account.
  buyer_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  payload jsonb NOT NULL,
  amount numeric(10, 2) NOT NULL CHECK (amount > 0),
  -- 'pending' → 'paid' | 'failed'. The pending → paid update is what lets only
  -- one of CardCom's two callbacks (redirect and webhook) fulfil the purchase.
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  low_profile_id text,
  payment_transaction_id text,
  -- The patient_packages or package_gifts row created once paid.
  result_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS package_checkouts_buyer_idx
  ON public.package_checkouts (buyer_id, created_at DESC);

-- Reached only through server actions and the CardCom routes using the service
-- role; it holds one person's purchase. Same lockdown as patient_packages.
ALTER TABLE public.package_checkouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.package_checkouts FROM anon, authenticated;
GRANT ALL ON public.package_checkouts TO service_role;
