-- Therapist receipts — client notes 2026-10-25 ("Practitioner profile —
-- missing fields"): "I didn't see where the practitioner uploads a receipt —
-- so that we pay them on שוטף+40 terms for treatments performed."
--
-- My Income already builds a monthly self-billing summary
-- (practitioner_invoices) that the therapist approves. What it never had is the
-- therapist's OWN accounting document: an עוסק פטור issues a receipt (קבלה) and
-- an עוסק מורשה / company a tax invoice (חשבונית מס), and the Therapist
-- Agreement §5.2 / §6.3 pays "שוטף +40 ... כנגד חשבונית או קבלה כדין". This
-- table holds that document, one per therapist per billing month.
--
-- Idempotent: every statement can run again without touching data that a
-- previous run, or an admin since, has already set. Until it runs, the income
-- page and /admin/invoices hide the receipt UI (isMissingTableError).

-- 1. The receipts.
--    status:
--      submitted — uploaded, waiting for an admin to check it against the
--                  month's payable sessions.
--      approved  — the document is valid; it will be paid on the due date
--                  (end of the billing month + platform_settings.payout_terms_days,
--                  computed on read, the same rule the payouts screen uses).
--      rejected  — wrong amount, wrong details, unreadable…; rejection_reason
--                  tells the therapist what to fix, and a new upload replaces
--                  the file and goes back to `submitted`.
--      paid      — the transfer went out (paid_at).
--    file_path is a path in the PRIVATE `client-documents` bucket
--    ("receipts/<user-id>/<ts>.<ext>"), never a public URL; it is served through
--    /api/client-document, which signs a short-lived URL for the owner or an
--    admin only.
CREATE TABLE IF NOT EXISTS public.practitioner_receipts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practitioner_id   uuid NOT NULL REFERENCES public.practitioner_profiles(id) ON DELETE CASCADE,
  period_start      date NOT NULL,
  period_end        date NOT NULL,
  file_path         text NOT NULL,
  file_name         text,
  -- The total written on the document, as the therapist typed it. Optional;
  -- admin compares it with what the month's payable sessions add up to.
  amount            numeric(10,2) CHECK (amount IS NULL OR amount >= 0),
  status            text NOT NULL DEFAULT 'submitted',
  rejection_reason  text,
  submitted_at      timestamptz NOT NULL DEFAULT now(),
  reviewed_at       timestamptz,
  reviewed_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  paid_at           timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT practitioner_receipts_status
    CHECK (status IN ('submitted', 'approved', 'rejected', 'paid')),
  CONSTRAINT practitioner_receipts_period CHECK (period_end >= period_start)
);

-- One receipt per therapist per month — a re-upload after a rejection replaces
-- the row (upsert on this pair) rather than piling up documents.
CREATE UNIQUE INDEX IF NOT EXISTS practitioner_receipts_period
  ON public.practitioner_receipts (practitioner_id, period_start);

-- /admin/invoices and the pending queue ask "what is waiting for review".
CREATE INDEX IF NOT EXISTS practitioner_receipts_status_idx
  ON public.practitioner_receipts (status, period_start);

-- 2. Access. Written and read only through the service-role client in server
--    actions and the upload route (the therapist's own rows, or admin).
--    Supabase grants ALL to anon/authenticated on a new table by default, and
--    TRUNCATE is not subject to RLS, so the grants are taken away explicitly —
--    otherwise a therapist could mark their own receipt approved or paid
--    through the REST API.
ALTER TABLE public.practitioner_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.practitioner_receipts FROM anon, authenticated;
GRANT ALL ON public.practitioner_receipts TO service_role;

COMMENT ON TABLE public.practitioner_receipts IS
  'The therapist''s own receipt / tax invoice for a billing month (client notes 2026-10-25). Service-role only.';
