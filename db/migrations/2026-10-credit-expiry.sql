-- Heali for Business credit validity, 2026-10 (client notes 2026-10-20 §8).
--
-- "Benefits are valid for two years from allocation. Balances accumulate in
-- full. Cancelling a monthly plan stops future charges and allocations only;
-- benefits already paid and allocated stay with employees until they expire."
--
-- 1. credits.expires_at — when the credit stops being usable. NULL means it
--    never expires, which is every credit that isn't a business benefit (card
--    refunds, admin grants, package refunds) and every credit issued before
--    this migration: nobody's existing balance changes retroactively.
-- 2. credit_status 'expired' — set by the daily job (lib/inngest/credit-expiry.ts)
--    once expires_at has passed. Until it runs, the code already treats a
--    past-expiry credit as unusable.
-- 3. bookings.applied_credits — which credits paid for a booking, as
--    [{ "amount": 250, "expiresAt": "2028-10-20T…" | null }, …], so a
--    cancellation hands back each part with its ORIGINAL expiry instead of
--    turning an expiring benefit into credit that never expires.
--
-- Idempotent and additive — safe to re-run. ALTER TYPE … ADD VALUE is allowed
-- inside the runner's transaction (PostgreSQL 12+) because nothing below uses
-- the new value in the same transaction.

ALTER TYPE public.credit_status ADD VALUE IF NOT EXISTS 'expired';

ALTER TABLE public.credits
  ADD COLUMN IF NOT EXISTS expires_at timestamp with time zone;

-- The expiry job's scan: active credits that have a date.
CREATE INDEX IF NOT EXISTS credits_active_expiry_idx
  ON public.credits (expires_at)
  WHERE status = 'active' AND expires_at IS NOT NULL;

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS applied_credits jsonb;
