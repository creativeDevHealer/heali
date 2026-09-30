-- 2026-10 — Write permissions for signed-in users (PRD §12.1 "secure data
-- storage"), the bank-details table, and unfinished Google sign-ups.
--
-- RLS decides WHICH rows a signed-in user may write, but until now not WHICH
-- COLUMNS: an owner could update their whole row through the REST API. So a
-- therapist could approve and publish their own profile, give themselves a
-- rating or a recommendation, approve their own treatment types at any price,
-- confirm or complete their own bookings; a patient could create a booking
-- that was already confirmed and paid, set its price, forge payment ids or the
-- QR scan, submit an approved review, ask for a refund of any amount; an
-- author could publish their own article. The 2026-10 lifecycle, payout and
-- track columns already had guard triggers; this closes the rest, the same way.
--
-- APPLY ONLY AFTER THE MATCHING APP CODE IS DEPLOYED. These writes used the
-- signed-in user's client and now use the service role, after an explicit
-- server-side ownership check:
--   * createBooking — the booking insert, the CardCom rollback delete and the
--     payment_low_profile_id update   (app/(public)/practitioners/[id]/book/actions.ts)
--   * cancelBooking — the status claim         (app/(patient)/my-treatments/actions.ts)
--   * approveBooking / declineBooking — the charge-failed, confirm and decline
--     updates                                  (app/(practitioner)/dashboard/actions.ts)
--   * confirmAttendance — the QR scan update   (app/(public)/scan/[code]/actions.ts)
--   * savePackageModel                          (app/(practitioner)/practitioner-onboarding/actions.ts)
--   * completeOnboarding (users.onboarding_completed) (app/(public)/questionnaire/actions.ts)
--   * getOrCreateConversation — the conversation insert (lib/messaging/actions.ts)
-- The writes that stay on the user's client are all still allowed below:
-- patient name (users.full_name), patient_profiles, questionnaire answers,
-- favorites, availability, messages (body on insert, read_at on update),
-- conversations.last_message_at, notifications.read_at, the article an author
-- submits or deletes, the review a patient submits, a refund request for one
-- of the patient's own active credits.
--
-- Admins: an admin session still passes every guard here (is_admin()). Admin
-- already has FOR ALL policies on these tables, and parts of the admin panel
-- write through the admin's own client; the guards are about patients and
-- therapists.
--
-- Idempotent: every statement can run again without effect.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. bookings — created, scheduled, priced, paid and completed by the server
-- ─────────────────────────────────────────────────────────────────────────────
-- Patients and therapists keep RLS UPDATE on their own bookings, so this names
-- the columns they may not touch: everything that decides whose session it is,
-- when, what it costs, whether it happened and what was paid. (What remains —
-- cancellation_reason, updated_at — changes nothing anyone is paid on.) A
-- booking can't be inserted by a signed-in user at all: createBooking checks
-- the slot, the track, the price and the package before its service-role
-- insert, and a direct insert would skip every one of those checks.
CREATE OR REPLACE FUNCTION public.bookings_protected_columns_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'bookings are created by the server only'
      USING ERRCODE = '42501';
  END IF;

  IF ROW(
       NEW.id, NEW.patient_id, NEW.practitioner_id, NEW.domain_id,
       NEW.scheduled_date, NEW.scheduled_time, NEW.duration_minutes,
       NEW.status, NEW.price_at_booking,
       NEW.payment_status, NEW.payment_reference, NEW.payment_low_profile_id,
       NEW.payment_token, NEW.payment_transaction_id, NEW.payment_failure_reason,
       NEW.qr_scanned_at, NEW.rescheduled_at, NEW.patient_package_id,
       NEW.google_event_id, NEW.spa_terms_accepted_at,
       NEW.for_minor, NEW.minor_name, NEW.minor_age, NEW.guardian_name,
       NEW.guardian_consent_at, NEW.created_at
     ) IS DISTINCT FROM ROW(
       OLD.id, OLD.patient_id, OLD.practitioner_id, OLD.domain_id,
       OLD.scheduled_date, OLD.scheduled_time, OLD.duration_minutes,
       OLD.status, OLD.price_at_booking,
       OLD.payment_status, OLD.payment_reference, OLD.payment_low_profile_id,
       OLD.payment_token, OLD.payment_transaction_id, OLD.payment_failure_reason,
       OLD.qr_scanned_at, OLD.rescheduled_at, OLD.patient_package_id,
       OLD.google_event_id, OLD.spa_terms_accepted_at,
       OLD.for_minor, OLD.minor_name, OLD.minor_age, OLD.guardian_name,
       OLD.guardian_consent_at, OLD.created_at
     ) THEN
    RAISE EXCEPTION 'booking status, schedule, price and payment columns are set by the server only'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS bookings_protected_columns_guard ON public.bookings;
CREATE TRIGGER bookings_protected_columns_guard
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.bookings_protected_columns_guard();

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. practitioner_profiles — review, visibility, pricing and rating are Heali's
-- ─────────────────────────────────────────────────────────────────────────────
-- Every app write to this table now goes through the service role; a therapist
-- keeps RLS UPDATE on their own row for the profile text itself (bio,
-- languages, phone, clinics…). Locked: approval (verification_status,
-- rejection_reason), publication (is_publicly_visible), what admin decides
-- (is_recommended, venue flags, display_name, the approved domains and
-- specialties that make them searchable), the price the discovery filter reads
-- (price, pricing_model), the QR code attendance is proven with, the rating
-- (average_rating, total_reviews), and the agreement signature timestamp.
--
-- The display-name and min-price sync triggers run as SECURITY DEFINER, so
-- their own updates of display_name and price pass. A profile inserted
-- directly by a signed-in user (RLS allows their own) starts as a hidden,
-- unreviewed draft, like one created at signup — the same way
-- practitioner_track_columns_guard resets the tracks.
CREATE OR REPLACE FUNCTION public.practitioner_profile_columns_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.verification_status := 'draft';
    NEW.rejection_reason := NULL;
    NEW.is_publicly_visible := false;
    NEW.is_recommended := false;
    NEW.average_rating := 0;
    NEW.total_reviews := 0;
    NEW.qr_code_url := NULL;
    NEW.price := 0;
    NEW.pricing_model := 'per_treatment';
    NEW.domain_ids := '{}';
    NEW.specialty_ids := '{}';
    NEW.agreement_signed_at := NULL;
    NEW.is_spa := false;
    NEW.spa_terms := NULL;
    NEW.spa_terms_en := NULL;
    NEW.has_protected_space := false;
    RETURN NEW;
  END IF;

  IF ROW(
       NEW.id, NEW.user_id, NEW.verification_status, NEW.rejection_reason,
       NEW.is_publicly_visible, NEW.is_recommended, NEW.average_rating,
       NEW.total_reviews, NEW.qr_code_url, NEW.price, NEW.pricing_model,
       NEW.domain_ids, NEW.specialty_ids, NEW.display_name,
       NEW.agreement_signed_at, NEW.is_spa, NEW.spa_terms, NEW.spa_terms_en,
       NEW.has_protected_space, NEW.created_at
     ) IS DISTINCT FROM ROW(
       OLD.id, OLD.user_id, OLD.verification_status, OLD.rejection_reason,
       OLD.is_publicly_visible, OLD.is_recommended, OLD.average_rating,
       OLD.total_reviews, OLD.qr_code_url, OLD.price, OLD.pricing_model,
       OLD.domain_ids, OLD.specialty_ids, OLD.display_name,
       OLD.agreement_signed_at, OLD.is_spa, OLD.spa_terms, OLD.spa_terms_en,
       OLD.has_protected_space, OLD.created_at
     ) THEN
    RAISE EXCEPTION 'practitioner review, visibility, pricing and rating columns are set by Heali only'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS practitioner_profile_columns_guard ON public.practitioner_profiles;
CREATE TRIGGER practitioner_profile_columns_guard
  BEFORE INSERT OR UPDATE ON public.practitioner_profiles
  FOR EACH ROW EXECUTE FUNCTION public.practitioner_profile_columns_guard();

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. practitioner_treatment_types — a therapist's write always awaits review
-- ─────────────────────────────────────────────────────────────────────────────
-- ptt_write_own lets a therapist write their own treatment types, and `status`
-- was part of that — approve your own type at any price, and it is bookable
-- and sets the price on your card. The app saves them through the service role
-- (saveTreatmentTypes, always 'pending'); anything written directly lands as
-- 'pending' too, whatever it asked for, so only an admin approves.
CREATE OR REPLACE FUNCTION public.ptt_status_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  NEW.status := 'pending';
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ptt_status_guard ON public.practitioner_treatment_types;
CREATE TRIGGER ptt_status_guard
  BEFORE INSERT OR UPDATE ON public.practitioner_treatment_types
  FOR EACH ROW EXECUTE FUNCTION public.ptt_status_guard();

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. reviews — a patient submits; admin approves
-- ─────────────────────────────────────────────────────────────────────────────
-- The insert policy only checked the booking was theirs, so a review could
-- arrive already 'approved' (public, counted in the rating) or rate a session
-- that never happened. Now: 'submitted' only, for their own completed session
-- that wasn't reported as a no-show, with ratings in range — exactly what
-- submitReview writes.
DROP POLICY IF EXISTS reviews_insert_own ON public.reviews;
CREATE POLICY reviews_insert_own ON public.reviews
  FOR INSERT
  WITH CHECK (
    status = 'submitted'
    AND rating BETWEEN 1 AND 5
    AND (heali_rating IS NULL OR heali_rating BETWEEN 1 AND 5)
    AND booking_id IN (
      SELECT b.id FROM public.bookings b
      WHERE b.patient_id = auth.uid()
        AND b.status = 'completed'
        AND b.outcome_report IS DISTINCT FROM 'no_show'
    )
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. articles — an author drafts and submits; admin approves
-- ─────────────────────────────────────────────────────────────────────────────
-- Neither the insert nor the update policy checked the status the row ended
-- up with, so an author could publish their own article (insert it approved,
-- or update a draft to approved) and attribute it to another therapist's
-- profile. Admin's own policy (articles_admin_all) is unchanged.
DROP POLICY IF EXISTS articles_insert_own ON public.articles;
CREATE POLICY articles_insert_own ON public.articles
  FOR INSERT
  WITH CHECK (
    author_id = auth.uid()
    AND status IN ('draft', 'submitted')
    AND (
      practitioner_id IS NULL
      OR practitioner_id IN (SELECT id FROM public.practitioner_profiles WHERE user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS articles_update_own ON public.articles;
CREATE POLICY articles_update_own ON public.articles
  FOR UPDATE
  USING (author_id = auth.uid() AND status IN ('draft', 'submitted'))
  WITH CHECK (
    author_id = auth.uid()
    AND status IN ('draft', 'submitted')
    AND (
      practitioner_id IS NULL
      OR practitioner_id IN (SELECT id FROM public.practitioner_profiles WHERE user_id = auth.uid())
    )
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. refund_requests — one request per active credit, for its own amount
-- ─────────────────────────────────────────────────────────────────────────────
-- The admin queue shows the request's `amount`, and the insert policy only
-- required status 'pending': a patient could ask for any amount, against
-- someone else's credit or none, and pre-fill the admin's notes. Now the
-- request must name one of their own active credits, for exactly its amount,
-- with nothing an admin fills in — what requestRefund writes.
DROP POLICY IF EXISTS refund_insert_own ON public.refund_requests;
CREATE POLICY refund_insert_own ON public.refund_requests
  FOR INSERT
  WITH CHECK (
    patient_id = auth.uid()
    AND status = 'pending'
    AND admin_notes IS NULL
    AND resolved_by_admin_id IS NULL
    AND resolved_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.credits c
      WHERE c.id = refund_requests.source_credit_id
        AND c.patient_id = auth.uid()
        AND c.status = 'active'
        AND c.amount = refund_requests.amount
    )
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. users — a signed-in user may change their name, nothing else
-- ─────────────────────────────────────────────────────────────────────────────
-- The column grant from 2026-06 still let a user set their own
-- onboarding_completed (skipping /complete-profile), terms_accepted_at
-- (forging consent), email (mail meant for them sent elsewhere) and
-- profile_photo_url. All of those are written by the server now; the only
-- direct write left is the patient's name from the personal area.
-- (REVOKE on the table also drops the old column grants.)
REVOKE UPDATE ON public.users FROM anon, authenticated;
GRANT UPDATE (full_name, updated_at) ON public.users TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. Messaging and notifications — only the fields the UI writes
-- ─────────────────────────────────────────────────────────────────────────────
-- messages_update_participant let either participant rewrite any message in the
-- thread — the other side's body or sender included. Updating is now for
-- marking read: read_at only, and only on messages the caller received (the
-- original 2026-05 intent). Inserts carry the sender, thread and body; the
-- policy still checks the sender is the caller and a participant.
REVOKE INSERT, UPDATE ON public.messages FROM anon, authenticated;
GRANT INSERT (conversation_id, sender_id, body) ON public.messages TO authenticated;
GRANT UPDATE (read_at) ON public.messages TO authenticated;

DROP POLICY IF EXISTS messages_update_participant ON public.messages;
CREATE POLICY messages_update_participant ON public.messages
  FOR UPDATE TO authenticated
  USING (
    sender_id <> auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND (c.patient_id = auth.uid() OR c.practitioner_user_id = auth.uid())
    )
  )
  WITH CHECK (
    sender_id <> auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND (c.patient_id = auth.uid() OR c.practitioner_user_id = auth.uid())
    )
  );

-- A participant could swap the other side of a conversation for any user.
-- Conversations are created by the server (getOrCreateConversation checks the
-- pairing); a participant only bumps last_message_at.
REVOKE INSERT, UPDATE ON public.conversations FROM anon, authenticated;
GRANT UPDATE (last_message_at) ON public.conversations TO authenticated;

-- The bell marks notifications read; their content is the server's.
REVOKE INSERT, UPDATE ON public.notifications FROM anon, authenticated;
GRANT UPDATE (read_at) ON public.notifications TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 9. practitioner_documents — approval is admin's
-- ─────────────────────────────────────────────────────────────────────────────
-- A therapist may add their own document rows (RLS), but not mark one approved.
-- The upload route writes these through the service role.
REVOKE INSERT, UPDATE ON public.practitioner_documents FROM anon, authenticated;
GRANT INSERT (practitioner_id, file_url, file_name, file_type) ON public.practitioner_documents TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10. practitioner_bank_details — service role only, again
-- ─────────────────────────────────────────────────────────────────────────────
-- 2026-06-rls-residuals.sql locked this table down, but the live table was
-- found with RLS OFF and full anon/authenticated privileges (recreated since,
-- most likely): anyone holding the public anon key could read every
-- therapist's bank account, or replace one to redirect a payout. Every read and
-- write in the app goes through the service role, which this leaves alone.
ALTER TABLE public.practitioner_bank_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.practitioner_bank_details FROM anon, authenticated;
GRANT ALL ON public.practitioner_bank_details TO service_role;
DROP POLICY IF EXISTS bank_admin_all ON public.practitioner_bank_details;
CREATE POLICY bank_admin_all ON public.practitioner_bank_details FOR ALL USING (public.is_admin());

-- The migration ledger (scripts/run-migration.mjs) was readable and writable
-- with the anon key too. The runner connects as the database owner.
ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.schema_migrations FROM anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 11. Google sign-ups that never finished registering
-- ─────────────────────────────────────────────────────────────────────────────
-- The OAuth callback used to mark a new Google patient onboarded on the spot,
-- with no consent recorded and none of the registration details (PRD §5.2,
-- §6.1). New sign-ups now stay unfinished until /complete-profile; this sends
-- the ones made before back there once, to agree and fill in what's missing
-- (what they already gave is prefilled). Google-only logins with no consent on
-- record; organisation accounts are left alone — their owners registered
-- through the business form.
UPDATE public.users u
   SET onboarding_completed = false,
       updated_at = now()
 WHERE u.role = 'patient'
   AND u.onboarding_completed = true
   AND u.terms_accepted_at IS NULL
   AND EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'google')
   AND NOT EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'email')
   AND NOT EXISTS (
     SELECT 1 FROM public.org_members m WHERE m.user_id = u.id AND m.joined_at IS NOT NULL
   );
