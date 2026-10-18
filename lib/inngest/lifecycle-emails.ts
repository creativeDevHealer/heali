import { inngest } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { localeForUser, type Locale } from "@/lib/email/locale";
import {
  firstTreatmentEmail,
  packageFinishedEmail,
  packageMidpointEmail,
  welcomeFollowUpEmail,
} from "@/lib/email/lifecycle-marketing-templates";
import {
  hasOptedOutOfMarketing,
  unsubscribeHeaders,
  unsubscribeUrl,
} from "@/lib/email/marketing";
import {
  localisedName,
  localisedNameMap,
  localisedSnapshotName,
  type LocalisableName,
} from "@/lib/taxonomy/localised";
import { redeemHref } from "@/lib/packages/redeem-link";
import { appNow } from "@/lib/availability/app-time";
import { publicSiteUrl } from "@/lib/site-url";
import { applyManagedLifecycleCopy } from "@/lib/email/managed-lifecycle";

/**
 * Lifecycle emails — client notes 2026-10-04 (part 3). Four automatic emails
 * to patients, each sent at most once per subject:
 *
 *   a. registrationFollowUpEmail — two hours after registration completes: how
 *      to use the package they bought by then, or how Heali works.
 *   b. firstTreatmentEmail — the day after their first completed treatment:
 *      thanks, book again, and a link to rate it if they haven't.
 *   c. packageMidpointEmail — a day after a booking takes a package to half its
 *      sessions used (rounded up; packages of two or more): progress, and a
 *      nudge to book the next one.
 *   d. packageFinishedEmail — the day after the package's last session takes
 *      place: an offer of the same package again, and similar ones.
 *
 * Where (d) fires: a package runs out when its last session is *booked*
 * (remaining hits 0), but the job waits for that session to be *completed*.
 * A booking can still be declined, lapse or be cancelled in time — each hands
 * the session back — and "you've finished your package, get another" would
 * then be wrong. Completion is when the patient has actually had the last
 * treatment, so the offer reads as a natural next step. It rides the same
 * `booking/completed` event as (b), and fires only once every session drawn
 * from the package is behind them — none still to come.
 *
 * "Used" sessions are counted from the bookings that drew on the package,
 * whoever booked them (the holder or a family member): every booking that is
 * not cancelled or declined, plus late cancellations (Terms §10.2 — the
 * session is used even though it didn't happen).
 *
 * All four are marketing: blocked accounts and anyone who unsubscribed
 * (lib/email/marketing.ts) get none, and each carries the unsubscribe link and
 * header. "Once" is automated_email_log, the ledger behind the welcome mail
 * and the B2B automations — read first, then claimed by inserting the row
 * before sending (db/migrations/2026-10-lifecycle-emails.sql makes a second
 * claim fail outright). A send that fails releases its claim and throws, so
 * Inngest retries it.
 *
 * The waits re-check everything when they wake: a run never trusts what was
 * true when its event fired.
 */

type Admin = ReturnType<typeof createAdminClient>;
type Row = Record<string, unknown>;
type Outcome = Record<string, string | number | boolean>;

/** automated_email_log kinds — also listed in the migration's unique index. */
export const LIFECYCLE_EMAIL_KINDS = {
  welcomeFollowUp: "lifecycle_welcome_followup",
  firstTreatment: "lifecycle_first_treatment",
  packageMidpoint: "lifecycle_package_midpoint",
  packageFinished: "lifecycle_package_finished",
} as const;

type LifecycleKind = (typeof LIFECYCLE_EMAIL_KINDS)[keyof typeof LIFECYCLE_EMAIL_KINDS];

// ── Shared ─────────────────────────────────────────────────────────────────

interface Recipient {
  id: string;
  email: string;
  name: string;
  locale: Locale;
}

/** A patient who may receive marketing email, or why not. */
async function marketingRecipient(admin: Admin, userId: string): Promise<Recipient | { skip: string }> {
  // `*` so the opt-out column is read once its migration has run.
  const { data: user } = await admin.from("users").select("*").eq("id", userId).maybeSingle();
  if (!user) return { skip: "user not found" };
  if (user.role !== "patient") return { skip: "not a patient" };
  if (user.is_blocked) return { skip: "blocked" };
  if (!user.email) return { skip: "no email" };
  if (hasOptedOutOfMarketing(user)) return { skip: "unsubscribed" };
  return {
    id: userId,
    email: user.email as string,
    name: (user.full_name as string | null) ?? "",
    locale: await localeForUser(userId),
  };
}

/** True / false, or null when the log can't be read — better none than two. */
async function alreadySent(admin: Admin, kind: LifecycleKind, refId: string): Promise<boolean | null> {
  const { data, error } = await admin
    .from("automated_email_log")
    .select("id")
    .eq("kind", kind)
    .eq("ref_id", refId)
    .limit(1);
  if (error) {
    console.error("[lifecycle-emails] log read failed:", error);
    return null;
  }
  return (data ?? []).length > 0;
}

/**
 * Claim, send, and release the claim if the send fails. The claim comes first
 * so two runs can't both send: with the migration's unique index the second
 * insert fails; before it, the read in `alreadySent` is the guard.
 */
async function sendOnce(
  admin: Admin,
  kind: LifecycleKind,
  refId: string,
  recipient: Recipient,
  template: { subject: string; html: string; text: string }
): Promise<Outcome> {
  const { data: claim, error: claimError } = await admin
    .from("automated_email_log")
    .insert({ kind, ref_id: refId })
    .select("id")
    .single();
  if (claimError || !claim) {
    if (claimError?.code === "23505") return { skipped: "already sent" };
    console.error("[lifecycle-emails] claim failed:", claimError);
    return { skipped: "log unwritable" };
  }

  const sent = await sendEmail({
    to: recipient.email,
    ...(await applyManagedLifecycleCopy(kind, recipient.locale, template)),
    headers: unsubscribeHeaders(recipient.id),
  });
  if (!sent.success) {
    await admin.from("automated_email_log").delete().eq("id", claim.id as string);
    throw new Error(`[lifecycle-emails] ${kind} not sent: ${sent.error ?? "unknown error"}`);
  }
  return { sent: kind };
}

/** What a package covers, by name — specialties first, being the narrower limit. Empty = everything. */
async function coverageNames(admin: Admin, pkg: Row, locale: Locale): Promise<string[]> {
  const specialtyIds = (pkg.specialty_ids as string[] | null) ?? [];
  const useSpecialties = specialtyIds.length > 0;
  const ids = useSpecialties ? specialtyIds : ((pkg.domain_ids as string[] | null) ?? []);
  if (ids.length === 0) return [];
  const { data } = await admin
    .from(useSpecialties ? "specialties" : "treatment_domains")
    .select("id, name, name_en")
    .in("id", ids);
  const names = localisedNameMap(data as (LocalisableName & { id: string })[] | null, locale);
  return ids.map((id) => names.get(id) ?? "").filter(Boolean);
}

/** The package's name as bought, in English when the catalogue still names it the same. */
async function packageDisplayName(admin: Admin, pkg: Row, locale: Locale): Promise<string> {
  const catalogueId = pkg.package_id as string | null;
  const { data: catalogue } = catalogueId
    ? await admin.from("treatment_packages").select("name, name_en").eq("id", catalogueId).maybeSingle()
    : { data: null };
  return localisedSnapshotName(pkg.package_name as string, catalogue, locale);
}

/** A session drawn from a package counts unless it was handed back. */
function sessionCounts(booking: Row): boolean {
  const status = booking.status as string;
  return (status !== "canceled" && status !== "declined") || Boolean(booking.late_canceled_at);
}

const OPEN_STATUSES = new Set(["requested", "pending_practitioner_approval", "confirmed"]);

function minutesOf(time: unknown): number {
  const [h, m] = String(time ?? "").split(":");
  return Number(h) * 60 + Number(m);
}

/** Booked from the package and still to take place (Israel time). */
function stillToCome(booking: Row, now: { date: string; minutes: number }): boolean {
  if (!OPEN_STATUSES.has(booking.status as string)) return false;
  const date = booking.scheduled_date as string;
  return date > now.date || (date === now.date && minutesOf(booking.scheduled_time) > now.minutes);
}

interface PackageUsage {
  pkg: Row;
  total: number;
  remaining: number;
  used: number;
  bookings: Row[];
}

async function packageUsage(admin: Admin, patientPackageId: string): Promise<PackageUsage | null> {
  // `*` on both: late_canceled_at and canceled_at arrived with migrations.
  const [{ data: pkg }, { data: bookings }] = await Promise.all([
    admin.from("patient_packages").select("*").eq("id", patientPackageId).maybeSingle(),
    admin.from("bookings").select("*").eq("patient_package_id", patientPackageId),
  ]);
  if (!pkg) return null;
  const rows = (bookings ?? []) as Row[];
  return {
    pkg,
    total: Number(pkg.total_sessions) || 0,
    remaining: Number(pkg.remaining_sessions) || 0,
    used: rows.filter(sessionCounts).length,
    bookings: rows,
  };
}

/** A treatment the patient actually had — completed, and not an approved no-show. */
function wasTreated(booking: Row | null | undefined): boolean {
  return Boolean(booking) && booking!.status === "completed" && booking!.outcome_report !== "no_show";
}

// ── a. Two hours after registration ───────────────────────────────────────

async function sendRegistrationFollowUp(userId: string): Promise<Outcome> {
  const admin = createAdminClient();
  const kind = LIFECYCLE_EMAIL_KINDS.welcomeFollowUp;
  const recipient = await marketingRecipient(admin, userId);
  if ("skip" in recipient) return { skipped: recipient.skip };
  const sent = await alreadySent(admin, kind, userId);
  if (sent !== false) return { skipped: sent ? "already sent" : "log unreadable" };
  // An organisation's owner registered to run its account, not to be treated —
  // the same reason the welcome mail skips them (lib/auth/welcome-email.ts).
  const { data: ownsOrg } = await admin
    .from("org_members")
    .select("id")
    .eq("user_id", userId)
    .eq("is_owner", true)
    .limit(1);
  if ((ownsOrg ?? []).length > 0) return { skipped: "organisation owner" };

  // Bought (or was given) a package by now: the newest one with sessions left.
  const { data: held } = await admin
    .from("patient_packages")
    .select("*")
    .eq("patient_id", userId)
    .is("canceled_at", null)
    .gt("remaining_sessions", 0)
    .order("created_at", { ascending: false })
    .limit(1);
  const pkg = (held ?? [])[0] as Row | undefined;

  const base = publicSiteUrl();
  const template = welcomeFollowUpEmail({
    name: recipient.name,
    heldPackage: pkg
      ? {
          name: await packageDisplayName(admin, pkg, recipient.locale),
          remainingSessions: Number(pkg.remaining_sessions) || 0,
          coverage: await coverageNames(admin, pkg, recipient.locale),
          redeemLink: `${base}${redeemHref(pkg.id as string)}`,
        }
      : null,
    discoveryLink: `${base}/discovery`,
    packagesLink: `${base}/packages`,
    unsubscribeLink: unsubscribeUrl(userId),
    locale: recipient.locale,
  });
  return sendOnce(admin, kind, userId, recipient, template);
}

export const registrationFollowUpEmail = inngest.createFunction(
  { id: "registration-follow-up-email", name: "Welcome follow-up 2h after registration" },
  { event: "patient/registration.completed" },
  async ({ event, step }) => {
    const userId = (event.data as { userId?: string }).userId;
    if (!userId) return { skipped: "missing userId" };

    await step.sleep("wait-2h", "2h");
    return await step.run("send-follow-up", () => sendRegistrationFollowUp(userId));
  }
);

// ── b. After the first completed treatment ────────────────────────────────

/**
 * The booking is the patient's first treatment: the earliest-scheduled of
 * their completed ones. "Earliest" rather than "only", so two sessions
 * completed close together still leave exactly one of them first, and a
 * patient whose history predates this email never gets it for a later one.
 */
async function firstTreatmentCheck(
  admin: Admin,
  bookingId: string
): Promise<{ patientId: string; booking: Row } | { skip: string }> {
  const { data: booking } = await admin.from("bookings").select("*").eq("id", bookingId).maybeSingle();
  if (!booking || !wasTreated(booking)) return { skip: "not a completed treatment" };
  const patientId = booking.patient_id as string;

  const { data: completed } = await admin
    .from("bookings")
    .select("id, scheduled_date, scheduled_time, outcome_report, status")
    .eq("patient_id", patientId)
    .eq("status", "completed")
    .order("scheduled_date", { ascending: true })
    .order("scheduled_time", { ascending: true })
    .order("id", { ascending: true });
  const first = ((completed ?? []) as Row[]).find(wasTreated);
  if (first?.id !== bookingId) return { skip: "not the first treatment" };
  return { patientId, booking };
}

async function sendFirstTreatment(bookingId: string): Promise<Outcome> {
  const admin = createAdminClient();
  const kind = LIFECYCLE_EMAIL_KINDS.firstTreatment;
  const check = await firstTreatmentCheck(admin, bookingId);
  if ("skip" in check) return { skipped: check.skip };
  const { patientId, booking } = check;

  const recipient = await marketingRecipient(admin, patientId);
  if ("skip" in recipient) return { skipped: recipient.skip };
  const sent = await alreadySent(admin, kind, patientId);
  if (sent !== false) return { skipped: sent ? "already sent" : "log unreadable" };

  // That session was the last of their own package: the "what's next" offer
  // (d) goes to them at the same time and thanks them already — one email, not
  // two. A family member's session from the holder's package still gets this.
  if (booking.patient_package_id) {
    const finished = await packageFinishedCheck(admin, bookingId);
    if ("usage" in finished && finished.usage.pkg.patient_id === patientId) {
      return { skipped: "package finished — covered by the package email" };
    }
  }

  const [{ data: profile }, { data: review }] = await Promise.all([
    admin
      .from("practitioner_profiles")
      .select("*, users!inner ( full_name )")
      .eq("id", booking.practitioner_id as string)
      .maybeSingle(),
    admin.from("reviews").select("id").eq("booking_id", bookingId).limit(1),
  ]);
  const therapist = profile as (Row & { users: { full_name: string | null } | null }) | null;
  // Their therapist's page while it's public; the therapist list otherwise.
  const listed =
    !!therapist &&
    therapist.verification_status === "approved" &&
    Boolean(therapist.is_publicly_visible) &&
    !therapist.suspended_at;

  const base = publicSiteUrl();
  const template = firstTreatmentEmail({
    name: recipient.name,
    therapistName: therapist?.users?.full_name || (therapist?.display_name as string | null) || "",
    bookAgainLink: listed ? `${base}/practitioners/${therapist!.id as string}` : `${base}/discovery`,
    reviewLink: (review ?? []).length > 0 ? null : `${base}/survey/${bookingId}`,
    unsubscribeLink: unsubscribeUrl(patientId),
    locale: recipient.locale,
  });
  return sendOnce(admin, kind, patientId, recipient, template);
}

export const firstTreatmentFollowUpEmail = inngest.createFunction(
  { id: "first-treatment-email", name: "Thank a patient the day after their first treatment" },
  { event: "booking/completed" },
  async ({ event, step }) => {
    const bookingId = (event.data as { bookingId?: string }).bookingId;
    if (!bookingId) return { skipped: "missing bookingId" };

    // Decided now, so every later treatment ends here instead of sleeping a day.
    const check = await step.run("check-first", async () => {
      const result = await firstTreatmentCheck(createAdminClient(), bookingId);
      return "skip" in result ? { skip: result.skip } : { first: true };
    });
    if ("skip" in check) return { skipped: check.skip };

    // The survey email goes out two hours after the session (send-survey-after-scan);
    // this one waits until the next day so the two don't arrive together.
    await step.sleep("wait-1d", "1d");
    return await step.run("send", () => sendFirstTreatment(bookingId));
  }
);

// ── c. Halfway through a package ──────────────────────────────────────────

async function midpointCheck(
  admin: Admin,
  patientPackageId: string
): Promise<{ usage: PackageUsage } | { skip: string }> {
  const usage = await packageUsage(admin, patientPackageId);
  if (!usage) return { skip: "package not found" };
  if (usage.pkg.canceled_at) return { skip: "package cancelled" };
  if (usage.total < 2) return { skip: "single-session package" };
  if (usage.used < Math.ceil(usage.total / 2)) return { skip: "not halfway yet" };
  // All used already: the offer after the last session (d) takes it from here.
  if (usage.used >= usage.total || usage.remaining <= 0) return { skip: "package used up" };
  return { usage };
}

async function sendMidpoint(patientPackageId: string): Promise<Outcome> {
  const admin = createAdminClient();
  const kind = LIFECYCLE_EMAIL_KINDS.packageMidpoint;
  const check = await midpointCheck(admin, patientPackageId);
  if ("skip" in check) return { skipped: check.skip };
  const { usage } = check;

  // The holder — also when a family member booked the session (Terms §8.5).
  const holderId = usage.pkg.patient_id as string;
  const recipient = await marketingRecipient(admin, holderId);
  if ("skip" in recipient) return { skipped: recipient.skip };
  const sent = await alreadySent(admin, kind, patientPackageId);
  if (sent !== false) return { skipped: sent ? "already sent" : "log unreadable" };

  const template = packageMidpointEmail({
    name: recipient.name,
    packageName: await packageDisplayName(admin, usage.pkg, recipient.locale),
    usedSessions: usage.used,
    totalSessions: usage.total,
    remainingSessions: usage.remaining,
    redeemLink: `${publicSiteUrl()}${redeemHref(patientPackageId)}`,
    unsubscribeLink: unsubscribeUrl(holderId),
    locale: recipient.locale,
  });
  return sendOnce(admin, kind, patientPackageId, recipient, template);
}

export const packageMidpointFollowUpEmail = inngest.createFunction(
  { id: "package-midpoint-email", name: "Encourage the next session halfway through a package" },
  { event: "package/session.used" },
  async ({ event, step }) => {
    const patientPackageId = (event.data as { patientPackageId?: string }).patientPackageId;
    if (!patientPackageId) return { skipped: "missing patientPackageId" };

    const check = await step.run("check-midpoint", async () => {
      const result = await midpointCheck(createAdminClient(), patientPackageId);
      return "skip" in result ? { skip: result.skip } : { halfway: true };
    });
    if ("skip" in check) return { skipped: check.skip };

    // A day's grace: the booking that crossed the line is still waiting for
    // the therapist, and a decline or a lapse within 24 hours hands the session
    // back. It also keeps this off the booking emails. Re-checked on waking.
    await step.sleep("wait-1d", "1d");
    return await step.run("send", () => sendMidpoint(patientPackageId));
  }
);

// ── d. After a package's last session ─────────────────────────────────────

/** The completed booking was the last session of a package that is now used up. */
async function packageFinishedCheck(
  admin: Admin,
  bookingId: string
): Promise<{ patientPackageId: string; usage: PackageUsage } | { skip: string }> {
  const { data: booking } = await admin.from("bookings").select("*").eq("id", bookingId).maybeSingle();
  if (!wasTreated(booking)) return { skip: "not a completed treatment" };
  const patientPackageId = booking!.patient_package_id as string | null;
  if (!patientPackageId) return { skip: "not a package session" };

  const usage = await packageUsage(admin, patientPackageId);
  if (!usage) return { skip: "package not found" };
  if (usage.pkg.canceled_at) return { skip: "package cancelled" };
  // Converted into another package leaves 0 behind without using it up.
  if (usage.remaining > 0 || usage.used < usage.total) return { skip: "sessions left" };
  const now = appNow();
  if (usage.bookings.some((b) => b.id !== bookingId && stillToCome(b, now))) {
    return { skip: "another session still to come" };
  }
  return { patientPackageId, usage };
}

/** Other catalogue packages sharing a treatment type with the finished one. */
function similarPackages(catalogue: Row[], finished: Row, locale: Locale, base: string) {
  const domains = new Set((finished.domain_ids as string[] | null) ?? []);
  if (domains.size === 0) return [];
  return catalogue
    .filter(
      (c) =>
        c.id !== finished.package_id &&
        ((c.domain_ids as string[] | null) ?? []).some((id) => domains.has(id))
    )
    .slice(0, 2)
    .map((c) => ({
      name: localisedName(c as unknown as LocalisableName, locale),
      link: `${base}/packages?buy=${encodeURIComponent(c.id as string)}`,
    }));
}

async function sendPackageFinished(bookingId: string): Promise<Outcome> {
  const admin = createAdminClient();
  const kind = LIFECYCLE_EMAIL_KINDS.packageFinished;
  const check = await packageFinishedCheck(admin, bookingId);
  if ("skip" in check) return { skipped: check.skip };
  const { patientPackageId, usage } = check;

  const holderId = usage.pkg.patient_id as string;
  const recipient = await marketingRecipient(admin, holderId);
  if ("skip" in recipient) return { skipped: recipient.skip };
  const sent = await alreadySent(admin, kind, patientPackageId);
  if (sent !== false) return { skipped: sent ? "already sent" : "log unreadable" };

  const { data: catalogue } = await admin
    .from("treatment_packages")
    .select("*")
    .order("created_at", { ascending: false });
  const rows = (catalogue ?? []) as Row[];
  const same = rows.find((c) => c.id === usage.pkg.package_id);

  const base = publicSiteUrl();
  const template = packageFinishedEmail({
    name: recipient.name,
    packageName: await packageDisplayName(admin, usage.pkg, recipient.locale),
    totalSessions: usage.total,
    // `?buy=` opens that package's purchase on arrival (app/(public)/packages).
    buyAgainLink: same
      ? `${base}/packages?buy=${encodeURIComponent(same.id as string)}`
      : `${base}/packages`,
    similar: similarPackages(rows, usage.pkg, recipient.locale, base),
    packagesLink: same ? `${base}/packages` : null,
    unsubscribeLink: unsubscribeUrl(holderId),
    locale: recipient.locale,
  });
  return sendOnce(admin, kind, patientPackageId, recipient, template);
}

export const packageFinishedFollowUpEmail = inngest.createFunction(
  { id: "package-finished-email", name: "Offer another package after a package's last session" },
  { event: "booking/completed" },
  async ({ event, step }) => {
    const bookingId = (event.data as { bookingId?: string }).bookingId;
    if (!bookingId) return { skipped: "missing bookingId" };

    const check = await step.run("check-last-session", async () => {
      const result = await packageFinishedCheck(createAdminClient(), bookingId);
      return "skip" in result ? { skip: result.skip } : { finished: true };
    });
    if ("skip" in check) return { skipped: check.skip };

    // The next day, like the first-treatment email: the survey has the evening.
    await step.sleep("wait-1d", "1d");
    return await step.run("send", () => sendPackageFinished(bookingId));
  }
);
