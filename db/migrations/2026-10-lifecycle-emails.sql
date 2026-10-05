-- Lifecycle emails — client notes 2026-10-04 (part 3): a follow-up two hours
-- after registration, a thank-you after the first treatment, a nudge halfway
-- through a package and an offer of another one after its last session
-- (lib/inngest/lifecycle-emails.ts).
--
-- Idempotent: safe to run more than once. The code works before it has run —
-- nobody can opt out yet (the unsubscribe page says it couldn't save), and the
-- once-only check falls back to reading the log before writing to it.

-- ── Opting out of marketing email ─────────────────────────────────────────
--
-- These four are marketing email, so each carries an unsubscribe link
-- (/unsubscribe, signed per account — lib/email/marketing.ts) and a one-click
-- List-Unsubscribe header (/api/email/unsubscribe). Null means subscribed; the
-- timestamp records when they opted out. Booking, order and payment emails are
-- not marketing and ignore it.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS marketing_emails_opted_out_at timestamptz;

-- ── Once per subject, enforced ────────────────────────────────────────────
--
-- automated_email_log is deliberately not unique on (kind, ref_id): the B2B
-- reminders repeat monthly (scripts/apply-email-log.mjs). The lifecycle emails
-- never repeat — one per account, one per first treatment, one per package —
-- so for their kinds the database refuses a second row. The job claims the row
-- before sending, and a run that loses the race gets 23505 and sends nothing.

CREATE UNIQUE INDEX IF NOT EXISTS automated_email_log_lifecycle_once
  ON public.automated_email_log (kind, ref_id)
  WHERE kind IN (
    'lifecycle_welcome_followup',
    'lifecycle_first_treatment',
    'lifecycle_package_midpoint',
    'lifecycle_package_finished'
  );
