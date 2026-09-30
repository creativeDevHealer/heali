-- A session paid out of a package is recorded as `paid`, not `charged`: no
-- money moved, but the therapist is still owed for it. The code has always
-- assumed that value (lib/payouts/amounts.ts PAYABLE_PAYMENT_STATUSES,
-- lib/payments/settle-cancellation.ts, the therapist's approve action), but it
-- was never added to the enum — so every booking paid with a package failed at
-- the insert with "invalid input value for enum payment_status".
ALTER TYPE public.payment_status ADD VALUE IF NOT EXISTS 'paid';
