-- Therapist-side fixes, October 2026 (PRD §7.2). Idempotent — safe to run more
-- than once. The application code reads this column defensively, so it keeps
-- working (with the old behaviour) until the migration has been applied.

-- 1. When the therapist last submitted their profile for approval.
--    The daily admin reminder about therapists waiting for approval measured
--    "waiting since" with `updated_at`, which moves on every edit a therapist
--    makes during review (PRD §7.3 allows editing then) and every time a
--    treatment-type row changes (the min-price trigger bumps it). A therapist
--    could therefore wait for weeks without the reminder ever firing.
--    submitForApproval writes this on every submission, including a
--    resubmission after a rejection.
ALTER TABLE public.practitioner_profiles
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz;

--    Therapists already waiting get their best-known submission time, so the
--    reminder doesn't treat them as submitted just now. `updated_at` is the
--    only record there is; it can only be later than the real submission, so
--    the reminder errs towards firing late rather than early.
UPDATE public.practitioner_profiles
   SET submitted_at = COALESCE(updated_at, created_at, now())
 WHERE submitted_at IS NULL
   AND verification_status IN ('submitted', 'pending_approval');

--    The reminder scans by status and age every day.
CREATE INDEX IF NOT EXISTS practitioner_profiles_pending_submitted_at_idx
  ON public.practitioner_profiles (submitted_at)
  WHERE verification_status IN ('submitted', 'pending_approval');
