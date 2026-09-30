-- Admin payouts, therapist tracks — client notes 2026-09-28 (§1) and the
-- Therapist Agreement of 16.09.2026 (§3.1–3.2, §7.4–7.5).
--
-- Idempotent: every statement can run again without touching data that a
-- previous run, or an admin since, has already set.

-- 1. Payout holds — Agreement §7.4. Heali may withhold only the amount in
--    dispute, for a reasonable inquiry, when there is a real suspicion of a
--    breach, a false report, a complaint or fraud; everything else is paid on
--    time. So a hold sits on the one booking, not on the therapist: the session
--    drops out of every payout screen until an admin releases it.
--
--    These columns are the current state only. Every hold and release is also
--    written to admin_booking_actions ('payout_hold' / 'payout_release'), which
--    is where the history lives.
--
--    payout_held_by deliberately has NO foreign key to users: bookings already
--    references users through patient_id, and a second path would make every
--    `users(...)` embed on bookings without an explicit FK hint ambiguous to
--    PostgREST (PGRST201) — there are several of those in the app. The admin id
--    is kept for the record; the audit row is the authoritative trail.
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS payout_hold_reason text,
  ADD COLUMN IF NOT EXISTS payout_held_at     timestamptz,
  ADD COLUMN IF NOT EXISTS payout_held_by     uuid;

-- Holds are rare; the payouts screen asks for them on every load.
CREATE INDEX IF NOT EXISTS bookings_payout_held_idx
  ON public.bookings (practitioner_id)
  WHERE payout_held_at IS NOT NULL;

-- Only the server writes payout state. Signed-in users reach `bookings` through
-- RLS with table-wide INSERT/UPDATE (patients and therapists still write their
-- own bookings through it), so without this a therapist could lift a hold on
-- their own session through the REST API — or mark it paid out. Every code path
-- that sets these uses the service-role client, which this lets through.
CREATE OR REPLACE FUNCTION public.bookings_payout_columns_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.paid_out_at IS NOT NULL
       OR NEW.payout_hold_reason IS NOT NULL
       OR NEW.payout_held_at IS NOT NULL
       OR NEW.payout_held_by IS NOT NULL THEN
      RAISE EXCEPTION 'booking payout columns are set by the server only'
        USING ERRCODE = '42501';
    END IF;
  ELSIF ROW(NEW.paid_out_at, NEW.payout_hold_reason, NEW.payout_held_at, NEW.payout_held_by)
        IS DISTINCT FROM
        ROW(OLD.paid_out_at, OLD.payout_hold_reason, OLD.payout_held_at, OLD.payout_held_by) THEN
    RAISE EXCEPTION 'booking payout columns are set by the server only'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS bookings_payout_columns_guard ON public.bookings;
CREATE TRIGGER bookings_payout_columns_guard
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.bookings_payout_columns_guard();

-- 2. Offsets — Agreement §7.5. A fixed, proven amount the therapist owes Heali,
--    deducted from their next payout after they were told about it. Not tied to
--    a booking, so it gets its own table.
--
--    An offset is open until one of two things happens to it:
--      applied_at  — it was deducted, when an admin marked that therapist's
--                    sessions paid. Stamped with the same instant as those
--                    sessions' paid_out_at, so undoing that payment can put the
--                    offset back.
--      released_at — an admin withdrew it before it was deducted.
--    Rows are never deleted: who added it, who released it, and why, stays.
CREATE TABLE IF NOT EXISTS public.payout_adjustments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practitioner_id  uuid NOT NULL REFERENCES public.practitioner_profiles(id) ON DELETE CASCADE,
  -- The deduction in shekels, always positive.
  amount           numeric(10,2) NOT NULL CHECK (amount > 0),
  reason           text NOT NULL,
  created_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  applied_at       timestamptz,
  applied_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  released_at      timestamptz,
  released_by      uuid REFERENCES public.users(id) ON DELETE SET NULL,
  release_reason   text,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- "What is still to be deducted from this therapist", oldest first.
CREATE INDEX IF NOT EXISTS payout_adjustments_open_idx
  ON public.payout_adjustments (practitioner_id, created_at)
  WHERE applied_at IS NULL AND released_at IS NULL;

-- Written and read only through the service-role client in server actions —
-- the admin payouts screen and the therapist's own income page. Supabase grants
-- ALL to anon/authenticated on a new table by default, and TRUNCATE is not
-- subject to RLS, so the grants are taken away explicitly.
ALTER TABLE public.payout_adjustments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payout_adjustments FROM anon, authenticated;
GRANT ALL ON public.payout_adjustments TO service_role;

-- 3. The audit table gains four actions. Its `action` column is free text, so
--    nothing changes structurally; this only keeps the list written down.
COMMENT ON COLUMN public.admin_booking_actions.action IS
  'cancel | payment_status | payout_paid | payout_unpaid | payout_hold | payout_release';

-- 4. Tracks — Agreement §3.1–3.2. Heali approves each therapist for the
--    packages track, the private-treatments track, or both, and may move them
--    between tracks. The therapist's own "join the package model" switch
--    (package_model_enabled) stays, but it is now a request: a therapist is on
--    the packages track only when they asked AND Heali approved.
--
--    Everyone already in the package model keeps it — the backfill runs only in
--    the run that creates the column, so a later re-run cannot undo an admin's
--    decision.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'practitioner_profiles'
       AND column_name = 'package_track_approved'
  ) THEN
    ALTER TABLE public.practitioner_profiles
      ADD COLUMN package_track_approved boolean NOT NULL DEFAULT false;
    UPDATE public.practitioner_profiles
       SET package_track_approved = package_model_enabled;
  END IF;
END $$;

-- Private treatments are what every therapist has done until now, so the
-- default keeps them all on it.
ALTER TABLE public.practitioner_profiles
  ADD COLUMN IF NOT EXISTS private_track_approved boolean NOT NULL DEFAULT true;

-- The approvals are Heali's. A therapist updates their own profile row through
-- RLS (the package switch itself is saved that way), so without this they could
-- approve themselves for a track through the REST API. Admin actions use the
-- service-role client, which this lets through; a new row takes the defaults.
CREATE OR REPLACE FUNCTION public.practitioner_track_columns_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.package_track_approved := false;
    NEW.private_track_approved := true;
  ELSIF NEW.package_track_approved IS DISTINCT FROM OLD.package_track_approved
        OR NEW.private_track_approved IS DISTINCT FROM OLD.private_track_approved THEN
    RAISE EXCEPTION 'practitioner tracks are set by Heali only'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS practitioner_track_columns_guard ON public.practitioner_profiles;
CREATE TRIGGER practitioner_track_columns_guard
  BEFORE INSERT OR UPDATE ON public.practitioner_profiles
  FOR EACH ROW EXECUTE FUNCTION public.practitioner_track_columns_guard();
