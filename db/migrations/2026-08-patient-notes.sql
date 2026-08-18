-- Patient Flow Dev Notes (July 2026) — schema changes.
-- Applied to prod directly via ALTER/CREATE (drizzle-kit push is unsafe here:
-- it prompts interactively on destructive changes and there is drift between
-- the Drizzle schema and the RLS work done in 2026-06).

-- #58 step 2 — "How was your experience with Heali?". Stored beside the
-- therapist review but never shown publicly or folded into their average.
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS heali_rating integer;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS heali_comment text;

-- #50 — a patient may move an appointment exactly once.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS rescheduled_at timestamptz;

-- #21 / #28 — admin-granted "Recommended Therapist" badge.
ALTER TABLE practitioner_profiles
  ADD COLUMN IF NOT EXISTS is_recommended boolean NOT NULL DEFAULT false;

-- #30 — the answer to "does a locking mechanism exist?" was no. The app did a
-- SELECT-then-INSERT, which two concurrent bookings can both pass. This makes
-- the database the arbiter; the loser gets a 23505 the action turns into
-- "המועד כבר נתפס".
CREATE UNIQUE INDEX IF NOT EXISTS bookings_active_slot_unique
  ON bookings (practitioner_id, scheduled_date, scheduled_time)
  WHERE status IN ('requested', 'pending_practitioner_approval', 'confirmed');

-- ============================================================
-- Therapist Flow Dev Notes (July 2026) — pricing rework, #12–#23.
-- ============================================================

-- Admin-editable platform values (#42). The package per-session figure is
-- read-only to therapists but admin can change it.
CREATE TABLE IF NOT EXISTS platform_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_settings (key, value) VALUES
  ('package_session_payout', '150'),
  ('percentage_therapist_share', '70')
ON CONFLICT (key) DO NOTHING;

-- One priced offering per treatment type, approved independently (#23), so a
-- therapist can stay live on one type while a new one waits on admin.
CREATE TABLE IF NOT EXISTS practitioner_treatment_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practitioner_id uuid NOT NULL REFERENCES practitioner_profiles(id) ON DELETE CASCADE,
  domain_id uuid REFERENCES treatment_domains(id) ON DELETE SET NULL,
  custom_domain_name text,
  specialty_ids uuid[] NOT NULL DEFAULT '{}',
  custom_specialty_names text[] NOT NULL DEFAULT '{}',
  price numeric(10,2) NOT NULL DEFAULT 0,
  certificate_url text,
  invoice_urls text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT treatment_type_named CHECK (domain_id IS NOT NULL OR custom_domain_name IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ptt_practitioner_idx ON practitioner_treatment_types (practitioner_id);

-- #15 — package participation is one switch for the whole therapist.
ALTER TABLE practitioner_profiles
  ADD COLUMN IF NOT EXISTS package_model_enabled boolean NOT NULL DEFAULT false;

-- practitioner_profiles.price is kept as the *entry* price (cheapest approved
-- block) so the discovery filter and sort keep working unchanged.
-- Function + trigger + backfill live in scripts/apply-treatment-types.mjs.
