-- SUPERSEDED — DO NOT RUN.
--
-- 2026-06-rls-residuals.sql deliberately moved these columns off
-- practitioner_profiles into the service-role-only `practitioner_bank_details`
-- table: profiles are publicly readable, so bank details sitting on them were
-- reachable with the anon key. Re-running this file would re-create the columns
-- and reopen that hole. The app reads practitioner_bank_details
-- (app/(admin)/admin/payouts/actions.ts). Kept only as a record of what was
-- originally applied.

-- Bank account fields on practitioner_profiles for payout routing.
-- Idempotent.
ALTER TABLE public.practitioner_profiles
  ADD COLUMN IF NOT EXISTS bank_name text,
  ADD COLUMN IF NOT EXISTS bank_account_number text,
  ADD COLUMN IF NOT EXISTS bank_branch_number text,
  ADD COLUMN IF NOT EXISTS bank_number text;
