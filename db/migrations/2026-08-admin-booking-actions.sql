-- Audit trail for the two admin actions on a transaction: cancelling someone
-- else's booking, and correcting its payment status.
--
-- Both move money or the record of money, and neither is done by the person the
-- booking belongs to, so "who did this and why" has to survive. There is no
-- general audit table in this schema and one booking can be touched more than
-- once, so this is append-only: a row per action, never updated.

CREATE TABLE IF NOT EXISTS public.admin_booking_actions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id  uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  admin_id    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- 'cancel' | 'payment_status'
  action      text NOT NULL,
  -- The payment status before the change, so a correction can be traced back.
  from_value  text,
  to_value    text,
  reason      text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_booking_actions_booking_idx
  ON public.admin_booking_actions (booking_id, created_at DESC);

-- Written and read only through the service-role client in admin server actions,
-- exactly like the rest of the admin surface. No anon or authenticated access.
ALTER TABLE public.admin_booking_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_booking_actions FROM anon, authenticated;
