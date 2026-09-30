-- The booking lifecycle rules from the client's Terms of Use (§5, §6, §10) and
-- Therapist Agreement (§4, §7, §8), dated 16.09.2026.
--
--   1. A request the therapist neither approves nor declines within 24 hours
--      lapses. It is cancelled and settled exactly like a declined request, and
--      `expired_at` records that it lapsed rather than being cancelled by anyone.
--   2. The patient may still cancel inside the last 24 hours, but a confirmed
--      session cancelled that late is charged in full (or its package session is
--      spent) — `late_canceled_at`.
--   3. A therapist who cancels a confirmed session refunds it in full and is not
--      paid for it — `practitioner_canceled_at`.
--   4. What happened to a session that the QR scan did not verify is reported
--      and then approved or rejected by an admin — the `outcome_*` columns.
--      'attended' is a manual attendance report (the QR could not be scanned),
--      'no_show' is a patient who did not arrive, and 'late_cancel' is filed by
--      the late cancellation itself so the therapist is paid only once an admin
--      approves it (Agreement §8.2).
--   5. Settling a lapsed, declined or cancelled request gives back the wallet
--      credit the patient spent on it — `applied_credit_amount`.
--
-- Therapist payouts read these columns: a session is payable when its QR was
-- scanned, or when its outcome report was approved; never once it lapsed or the
-- therapist cancelled it.
--
-- Idempotent: every statement can run again without effect.

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS expired_at timestamptz,
  ADD COLUMN IF NOT EXISTS late_canceled_at timestamptz,
  ADD COLUMN IF NOT EXISTS practitioner_canceled_at timestamptz,
  -- 'attended' | 'no_show' | 'late_cancel'
  ADD COLUMN IF NOT EXISTS outcome_report text,
  -- The therapist's own words; for 'late_cancel' it stays empty.
  ADD COLUMN IF NOT EXISTS outcome_report_note text,
  ADD COLUMN IF NOT EXISTS outcome_reported_at timestamptz,
  -- 'pending' | 'approved' | 'rejected'
  ADD COLUMN IF NOT EXISTS outcome_review_status text,
  ADD COLUMN IF NOT EXISTS outcome_reviewed_at timestamptz,
  -- No FK on purpose: a second bookings → users foreign key makes every
  -- unhinted `users(...)` embed on bookings ambiguous to PostgREST (PGRST201).
  ADD COLUMN IF NOT EXISTS outcome_reviewed_by uuid,
  -- Wallet credit the patient put towards this booking when it was made.
  -- `price_at_booking` is stored AFTER credit, so without this a cancelled or
  -- lapsed booking had no record of the credit it consumed and could not give
  -- it back. Null on bookings made before the column existed.
  ADD COLUMN IF NOT EXISTS applied_credit_amount numeric(10,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bookings_outcome_report_valid'
  ) THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT bookings_outcome_report_valid
      CHECK (outcome_report IS NULL OR outcome_report IN ('attended', 'no_show', 'late_cancel'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bookings_outcome_review_status_valid'
  ) THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT bookings_outcome_review_status_valid
      CHECK (outcome_review_status IS NULL OR outcome_review_status IN ('pending', 'approved', 'rejected'));
  END IF;

  -- A report is always under review or reviewed, and a review is always of a
  -- report — never one without the other.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bookings_outcome_report_reviewed'
  ) THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT bookings_outcome_report_reviewed
      CHECK ((outcome_report IS NULL) = (outcome_review_status IS NULL));
  END IF;
END $$;

-- Only the server writes these columns. Signed-in users reach `bookings` through
-- RLS with table-wide INSERT/UPDATE (the patient's and therapist's own actions
-- still write through it), so without this a therapist could approve their own
-- no-show report through the REST API and be paid for it, or a patient could
-- invent the credit they are owed back. Every code path that sets them uses the
-- service-role client, which this lets through.
CREATE OR REPLACE FUNCTION public.bookings_lifecycle_columns_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.expired_at IS NOT NULL
       OR NEW.late_canceled_at IS NOT NULL
       OR NEW.practitioner_canceled_at IS NOT NULL
       OR NEW.outcome_report IS NOT NULL
       OR NEW.outcome_report_note IS NOT NULL
       OR NEW.outcome_reported_at IS NOT NULL
       OR NEW.outcome_review_status IS NOT NULL
       OR NEW.outcome_reviewed_at IS NOT NULL
       OR NEW.outcome_reviewed_by IS NOT NULL
       OR NEW.applied_credit_amount IS NOT NULL THEN
      RAISE EXCEPTION 'booking lifecycle columns are set by the server only'
        USING ERRCODE = '42501';
    END IF;
  ELSIF ROW(
          NEW.expired_at, NEW.late_canceled_at, NEW.practitioner_canceled_at,
          NEW.outcome_report, NEW.outcome_report_note, NEW.outcome_reported_at,
          NEW.outcome_review_status, NEW.outcome_reviewed_at, NEW.outcome_reviewed_by,
          NEW.applied_credit_amount
        ) IS DISTINCT FROM ROW(
          OLD.expired_at, OLD.late_canceled_at, OLD.practitioner_canceled_at,
          OLD.outcome_report, OLD.outcome_report_note, OLD.outcome_reported_at,
          OLD.outcome_review_status, OLD.outcome_reviewed_at, OLD.outcome_reviewed_by,
          OLD.applied_credit_amount
        ) THEN
    RAISE EXCEPTION 'booking lifecycle columns are set by the server only'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS bookings_lifecycle_columns_guard ON public.bookings;
CREATE TRIGGER bookings_lifecycle_columns_guard
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.bookings_lifecycle_columns_guard();

-- The admin review queue reads "reports still pending", oldest first.
CREATE INDEX IF NOT EXISTS bookings_outcome_pending_idx
  ON public.bookings (outcome_reported_at)
  WHERE outcome_review_status = 'pending';

-- The hourly expiry sweep reads "requests still waiting on the therapist".
CREATE INDEX IF NOT EXISTS bookings_awaiting_approval_idx
  ON public.bookings (created_at)
  WHERE status IN ('requested', 'pending_practitioner_approval');
