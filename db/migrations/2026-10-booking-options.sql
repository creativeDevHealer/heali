-- Booking options from the client's Terms of Use (§4, §11) and Therapist
-- Agreement (§9.2), dated 16.09.2026. Idempotent — safe to run more than once.

-- 1. Session length (Terms §4, Agreement §9.2).
--    A treatment is 55 minutes; a different length is allowed only when Heali
--    approves it, and the patient sees it before booking. The therapist sets it
--    per treatment type, and like every other field of a treatment type it goes
--    back through admin approval when changed.
ALTER TABLE public.practitioner_treatment_types
  ADD COLUMN IF NOT EXISTS duration_minutes integer NOT NULL DEFAULT 55;

--    Snapshotted onto the booking, so a later change to the treatment type
--    can't stretch or shrink an appointment that already exists. Slot
--    generation, overlap checks, the Google Calendar event and the
--    add-to-calendar link all read it. Existing bookings take the default.
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS duration_minutes integer NOT NULL DEFAULT 55;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'practitioner_treatment_types_duration_check'
  ) THEN
    ALTER TABLE public.practitioner_treatment_types
      ADD CONSTRAINT practitioner_treatment_types_duration_check
      CHECK (duration_minutes > 0 AND duration_minutes <= 720);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_duration_check') THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT bookings_duration_check
      CHECK (duration_minutes > 0 AND duration_minutes <= 720);
  END IF;
END $$;

-- 2. Spa venues (Terms §11.1).
--    Admin marks a therapist/venue as a spa and enters the venue's own terms,
--    which the patient must accept when booking there. spa_terms_en is the
--    English version; empty means the Hebrew text is shown to everyone.
ALTER TABLE public.practitioner_profiles
  ADD COLUMN IF NOT EXISTS is_spa boolean NOT NULL DEFAULT false;
ALTER TABLE public.practitioner_profiles
  ADD COLUMN IF NOT EXISTS spa_terms text;
ALTER TABLE public.practitioner_profiles
  ADD COLUMN IF NOT EXISTS spa_terms_en text;

--    When the patient ticked "I've read and accept the venue's terms". Null for
--    every booking at a venue that isn't a spa.
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS spa_terms_accepted_at timestamptz;

-- 3. Booking for a minor (Terms §4, Privacy Policy §22).
--    Accounts stay 18+: the account holder is the parent/guardian and books on
--    the child's behalf, consenting as part of the booking. Under 16 the child
--    must arrive with an adult; at 16–17 they may come alone on that consent.
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS for_minor boolean NOT NULL DEFAULT false;
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS minor_name text;
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS minor_age integer;
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS guardian_name text;
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS guardian_consent_at timestamptz;

--    A minor booking carries all of its details, and an age that is a minor's.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_minor_age_check') THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT bookings_minor_age_check
      CHECK (minor_age IS NULL OR (minor_age >= 0 AND minor_age <= 17));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_minor_details_check') THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT bookings_minor_details_check
      CHECK (
        NOT for_minor
        OR (
          minor_name IS NOT NULL
          AND minor_age IS NOT NULL
          AND guardian_name IS NOT NULL
          AND guardian_consent_at IS NOT NULL
        )
      );
  END IF;
END $$;
