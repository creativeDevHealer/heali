-- English display names for admin-managed data, plus the user's preferred
-- language for email.
--
-- Treatment-type, speciality and package names are DATA, not UI copy: they live
-- in the database, admin and therapists create new ones, and they are
-- interpolated into pages, emails and calendar entries. next-intl cannot hold
-- them — a row added next week would have no message key — so the translation
-- lives beside the row.
--
-- Every column here is nullable on purpose. Null means "no English yet", and
-- every read falls back to the Hebrew name, so an untranslated row renders
-- exactly as it does today rather than blank.

ALTER TABLE public.treatment_domains  ADD COLUMN IF NOT EXISTS name_en        text;
ALTER TABLE public.specialties        ADD COLUMN IF NOT EXISTS name_en        text;
ALTER TABLE public.treatment_packages ADD COLUMN IF NOT EXISTS name_en        text;
ALTER TABLE public.treatment_packages ADD COLUMN IF NOT EXISTS description_en text;
-- Article categories, which reach the reader the same way through the article
-- list, the article page and the chips on a practitioner's profile.
ALTER TABLE public.categories         ADD COLUMN IF NOT EXISTS name_en        text;

-- Which gift package a B2B send was for. `package_label` records the Hebrew
-- text as it read at send time, which is the right thing to keep, but it leaves
-- the scheduled dispatcher — running days later — unable to name the package in
-- any other language. The key is stable and matches lib/settings/b2b.ts.
ALTER TABLE public.org_gift_sends ADD COLUMN IF NOT EXISTS package_key text;

-- Preferred language — patient note P3 / therapist note T1.
--
-- The UI reads a cookie, but email cannot: a job sending a reminder at 03:00 has
-- no request behind it. Null means "never chose", which is Hebrew.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS locale text;

-- Name matches what scripts/apply-user-locale.mjs already created in production,
-- so re-running this file is a no-op rather than adding a second identical check.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_locale_supported'
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_locale_supported
      CHECK (locale IS NULL OR locale IN ('he', 'en'));
  END IF;
END $$;

-- Addresses are case-insensitive, but `localesForEmails` resolves a whole
-- roster's language in one round trip and PostgREST offers no case-insensitive
-- set membership, so it compares lowercased input against the stored value. A
-- mixed-case row would miss and silently fall back to Hebrew.
UPDATE public.users SET email = lower(email) WHERE email <> lower(email);
