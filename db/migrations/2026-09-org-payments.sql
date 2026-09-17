-- Client notes, 2026-09-17 — organisations: company greeting, CardCom payments.
--
-- 1. A gift send can carry a greeting from the company, shown in the email
--    every recipient gets.
-- 2. Gift sends are paid through CardCom before anything is sent: the hosted
--    payment session, the resulting transaction and when it was paid.
-- 3. An organisation's card is saved (as a CardCom token — never card
--    details) so a recurring plan can be charged month by month.
-- 4. Each monthly retainer charge records its CardCom transaction.
ALTER TABLE public.org_gift_sends
  ADD COLUMN IF NOT EXISTS greeting_message text,
  ADD COLUMN IF NOT EXISTS payment_low_profile_id text,
  ADD COLUMN IF NOT EXISTS payment_transaction_id text,
  ADD COLUMN IF NOT EXISTS paid_at timestamptz;

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS saved_card_expiry text,
  ADD COLUMN IF NOT EXISTS saved_card_added_at timestamptz;

ALTER TABLE public.org_retainer_charges
  ADD COLUMN IF NOT EXISTS transaction_id text;
