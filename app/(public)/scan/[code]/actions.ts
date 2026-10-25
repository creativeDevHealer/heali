"use server";

import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
import { appNow } from "@/lib/availability/app-time";
import { afterAttendanceConfirmed } from "@/lib/bookings/attendance";
import { checkRateLimit } from "@/lib/rate-limit";
import { sendEmail } from "@/lib/email/client";
import { localeForUser } from "@/lib/email/locale";
import { attendanceLinkEmail } from "@/lib/email/templates";
import { isMissingColumnError } from "@/lib/supabase/schema-errors";
import { publicSiteUrl } from "@/lib/site-url";

/**
 * The therapist's printed card — /scan/<therapist token>, PRD §9.3.
 *
 * Client notes 2026-10-25: "I scanned the QR code and it took me to log in.
 * Scanning should lead to confirming the treatment WITHOUT logging in." The
 * card names the therapist, not the appointment, so something still has to say
 * whose session it is:
 *
 * - Signed in: the session does, as before (confirmAttendance).
 * - Signed out: the patient types the email or phone on their account
 *   (requestScanLink). If that matches a confirmed booking with this therapist
 *   from the last few days, the server emails the account's own address the
 *   booking's single-use /attend link — the same token the therapist's
 *   per-appointment code carries — and the patient confirms there. The page
 *   says the same thing whether or not anything matched, so typing someone's
 *   details reveals nothing, and only the inbox owner can act on the link.
 */

interface AttendanceResult {
  success: boolean;
  error?: string;
  practitionerName?: string;
  /** For the on-the-spot review (app/(public)/attend/[token]/attendance-done). */
  reviewToken?: string;
}

/** The card's therapist, through the service role: the token is the secret. */
async function practitionerByQrCode(qrCode: string) {
  if (!qrCode || qrCode.length > 100) return null;
  // A therapist whose profile is hidden from the public list (e.g. still
  // waiting on a photo) still sees patients, so no visibility filter.
  const { data } = await createAdminClient()
    .from("practitioner_profiles")
    .select("id, display_name")
    .eq("qr_code_url", qrCode)
    .maybeSingle();
  return data as { id: string; display_name: string | null } | null;
}

/** For the page: who the card belongs to, or null for a code that isn't one. */
export async function fetchScanPractitioner(qrCode: string): Promise<{ name: string } | null> {
  const practitioner = await practitionerByQrCode(qrCode);
  return practitioner ? { name: practitioner.display_name ?? "" } : null;
}

export async function confirmAttendance(qrCode: string): Promise<AttendanceResult> {
  const t = await getTranslations("actionErrors");
  const tScan = await getTranslations("surveyScan");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) return { success: false, error: t("signInToConfirmAttendance") };

  const rl = await checkRateLimit({
    bucket: "scan-confirm",
    max: 10,
    windowSeconds: 60,
    identifier: user.id,
  });
  if (!rl.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const practitioner = await practitionerByQrCode(qrCode);
  if (!practitioner) {
    return { success: false, error: t("invalidQrCode") };
  }

  // Only allow completing a booking on/after its scheduled date — never a
  // future appointment (prevents a patient self-completing early to unlock the
  // review flow). Pick the most recent eligible confirmed booking. "Today" is
  // Israel's: the UTC date is still yesterday for the first hours of the day.
  const today = appNow().date;

  const { data: booking } = await supabase
    .from("bookings")
    .select("id, scheduled_date, scheduled_time, domain_id")
    .eq("patient_id", user.id)
    .eq("practitioner_id", practitioner.id)
    .eq("status", "confirmed")
    // Agreement §8.2 — the therapist has reported that the patient never came.
    // The QR is a fixed code a patient can keep a photo of, so a scan after
    // that report proves nothing; the admin reviewing the report decides.
    .or("outcome_report.is.null,outcome_report.neq.no_show")
    .lte("scheduled_date", today)
    .order("scheduled_date", { ascending: false })
    .order("scheduled_time", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!booking) {
    return { success: false, error: t("noConfirmedBookingWithPractitioner") };
  }

  // Mark as completed. Service role — status and qr_scanned_at are what the
  // therapist is paid on, so only the server writes them
  // (db/migrations/2026-10-security.sql). The filters repeat the checks above
  // on the write itself: this patient's own booking, still confirmed.
  // The review token lets the patient rate the session on the spot, like the
  // per-appointment flow (client notes 2026-10-25); a per-appointment code
  // already minted for this booking is spent with it.
  const reviewToken = crypto.randomUUID();
  const now = new Date().toISOString();
  const admin = createAdminClient();
  let { data: completed, error: updateError } = await admin
    .from("bookings")
    .update({
      status: "completed",
      qr_scanned_at: now,
      attendance_token: null,
      attendance_review_token: reviewToken,
      updated_at: now,
    })
    .eq("id", booking.id)
    .eq("patient_id", user.id)
    .eq("status", "confirmed")
    .select("id");

  // Before db/migrations/2026-10-attendance-*.sql has run: complete without
  // the token columns; the survey email two hours later still asks for a review.
  const reviewTokenAvailable = !updateError;
  if (updateError && isMissingColumnError(updateError)) {
    ({ data: completed, error: updateError } = await admin
      .from("bookings")
      .update({ status: "completed", qr_scanned_at: now, updated_at: now })
      .eq("id", booking.id)
      .eq("patient_id", user.id)
      .eq("status", "confirmed")
      .select("id"));
  }

  // Nothing updated: the booking stopped being confirmed since it was read
  // (cancelled in the meantime, say) — there is no session to confirm.
  if (updateError || !completed || completed.length === 0) {
    return { success: false, error: tScan("scanConfirmError") };
  }

  // The survey nudge, the lifecycle emails and the therapist's notice — shared
  // with the per-appointment flow. The patient was signed in, so they know.
  await afterAttendanceConfirmed({
    bookingId: booking.id as string,
    patientId: user.id,
    practitionerId: practitioner.id,
    domainId: (booking.domain_id as string | null) ?? null,
    scheduledDate: booking.scheduled_date as string,
    scheduledTime: String(booking.scheduled_time).slice(0, 5),
  });

  return {
    success: true,
    practitionerName: practitioner.display_name ?? "",
    reviewToken: reviewTokenAvailable ? reviewToken : undefined,
  };
}

// ── Signed out: identify the booking by email or phone ──────────────────────

/**
 * How far back a signed-out scan looks. The card is scanned in the treatment
 * room, so today's session is the one meant; the slack covers a scan made on
 * the way home late at night or the next morning. Narrow on purpose — the
 * signed-in flow, where the session proves who is asking, has no such limit.
 */
const SCAN_LOOKBACK_DAYS = 2;

/** An Israeli phone number in one shape: digits only, local leading 0. */
function normalisePhone(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("972")) digits = `0${digits.slice(3)}`;
  if (digits.length === 9 && !digits.startsWith("0")) digits = `0${digits}`;
  return digits;
}

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

type Contact = { kind: "email"; value: string } | { kind: "phone"; value: string };

function parseContact(raw: string): Contact | null {
  const value = raw.trim();
  if (!value || value.length > 254) return null;
  if (value.includes("@")) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
      ? { kind: "email", value: value.toLowerCase() }
      : null;
  }
  const phone = normalisePhone(value);
  return /^0\d{8,9}$/.test(phone) ? { kind: "phone", value: phone } : null;
}

/**
 * Step one of the signed-out scan. Answers the same for a match and a miss —
 * the work that differs runs after the response (`after`), so neither the
 * answer nor its timing says whether these details have a booking here.
 */
export async function requestScanLink(
  qrCode: string,
  rawContact: string
): Promise<{ success: boolean; error?: string }> {
  const t = await getTranslations("actionErrors");
  const tGuest = await getTranslations("scanGuest");

  const contact = parseContact(rawContact);
  if (!contact) return { success: false, error: tGuest("invalidContact") };

  // Per IP, against walking through people's details from one place…
  const byIp = await checkRateLimit({ bucket: "scan-link-ip", max: 5, windowSeconds: 600 });
  if (!byIp.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: byIp.retryAfterSeconds }) };
  }
  // …and per card + details, so nobody can fill a patient's inbox.
  const byContact = await checkRateLimit({
    bucket: "scan-link-contact",
    max: 3,
    windowSeconds: 900,
    identifier: `${qrCode}:${contact.value}`,
  });
  if (!byContact.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: byContact.retryAfterSeconds }) };
  }

  const practitioner = await practitionerByQrCode(qrCode);
  if (!practitioner) return { success: false, error: t("invalidQrCode") };

  after(async () => {
    try {
      await sendScanLinkIfMatched(practitioner, contact);
    } catch (err) {
      console.error("[scan] attendance link failed:", err);
    }
  });

  return { success: true };
}

async function sendScanLinkIfMatched(
  practitioner: { id: string; display_name: string | null },
  contact: Contact
): Promise<void> {
  const admin = createAdminClient();
  const today = appNow().date;

  // This therapist's confirmed sessions from the last few days — a handful of
  // rows — matched in code, since phone numbers are stored as typed.
  const { data: bookings } = await admin
    .from("bookings")
    .select("id, patient_id, scheduled_date, scheduled_time, attendance_token")
    .eq("practitioner_id", practitioner.id)
    .eq("status", "confirmed")
    .or("outcome_report.is.null,outcome_report.neq.no_show")
    .gte("scheduled_date", shiftDate(today, -SCAN_LOOKBACK_DAYS))
    .lte("scheduled_date", today)
    .order("scheduled_date", { ascending: false })
    .order("scheduled_time", { ascending: false })
    .limit(50);
  if (!bookings || bookings.length === 0) return;

  const patientIds = [...new Set(bookings.map((b) => b.patient_id as string))];
  const [{ data: users }, { data: profiles }] = await Promise.all([
    admin.from("users").select("id, email, full_name").in("id", patientIds),
    contact.kind === "phone"
      ? admin.from("patient_profiles").select("user_id, phone").in("user_id", patientIds)
      : Promise.resolve({ data: [] as { user_id: string; phone: string | null }[] }),
  ]);

  const matchedIds = new Set<string>(
    contact.kind === "email"
      ? (users ?? [])
          .filter((u) => (u.email as string | null)?.trim().toLowerCase() === contact.value)
          .map((u) => u.id as string)
      : (profiles ?? [])
          .filter((p) => p.phone && normalisePhone(p.phone as string) === contact.value)
          .map((p) => p.user_id as string)
  );
  // The most recent session of the matched patient (rows are newest first).
  const booking = bookings.find((b) => matchedIds.has(b.patient_id as string));
  if (!booking) return;
  const patient = (users ?? []).find((u) => u.id === booking.patient_id);
  // Always the address on the account — never the one typed: a phone number
  // proves nothing by itself, the inbox does.
  if (!patient?.email) return;

  // The booking's single-use code, the one the therapist's per-appointment QR
  // shows (app/(practitioner)/dashboard/attendance-qr-actions.ts) — reused if
  // already minted, so both routes close the same session exactly once.
  let token = (booking.attendance_token as string | null) ?? null;
  if (!token) {
    token = crypto.randomUUID();
    const { data: written, error } = await admin
      .from("bookings")
      .update({ attendance_token: token })
      .eq("id", booking.id)
      .is("attendance_token", null)
      .select("attendance_token");
    if (error) {
      console.error("[scan] attendance token write failed:", error);
      return;
    }
    // Minted by the therapist's screen in the meantime: use theirs.
    if (!written || written.length === 0) {
      const { data: current } = await admin
        .from("bookings")
        .select("attendance_token")
        .eq("id", booking.id)
        .maybeSingle();
      token = (current?.attendance_token as string | null) ?? null;
      if (!token) return;
    }
  }

  const locale = await localeForUser(patient.id as string);
  const { subject, html, text } = attendanceLinkEmail({
    patientName: (patient.full_name as string | null) ?? "",
    practitionerName: practitioner.display_name ?? "",
    date: booking.scheduled_date as string,
    time: String(booking.scheduled_time).slice(0, 5),
    attendUrl: `${publicSiteUrl()}/attend/${encodeURIComponent(token)}`,
    locale,
  });
  await sendEmail({ to: patient.email as string, subject, html, text });
}
