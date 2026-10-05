"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { practitionerNewBookingEmail } from "@/lib/email/templates";
import { localeForUser } from "@/lib/email/locale";
import { publicSiteUrl } from "@/lib/site-url";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  localisedNameMap,
  localisedSnapshotName,
} from "@/lib/taxonomy/localised";
import { isCardcomEnabled, createLowProfile } from "@/lib/payments/cardcom";
import { checkRateLimit } from "@/lib/rate-limit";
import { type BusyWindow } from "@/lib/availability/busy";
import { isPastSlot } from "@/lib/availability/app-time";
import {
  availableSessionStarts,
  checkSessionSlot,
  lostOverlapRace,
  patientHasOverlap,
} from "@/lib/availability/schedule";
import { isPractitionerOnTrack, trackForBooking } from "@/lib/tracks";
import { DEFAULT_SESSION_MINUTES, sessionMinutes } from "@/lib/availability/duration";
import { minorInputProblem, type MinorBookingInput } from "@/lib/bookings/minor";
import { inngest } from "@/lib/inngest/client";
import { emitLifecycleEvent } from "@/lib/inngest/lifecycle-events";
import { fetchSharedPackages, isAuthorisedFamilyMember } from "@/lib/packages/family";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/request";

interface ActionResult {
  success: boolean;
  error?: string;
  bookingId?: string;
  /** When CardCom is enabled, the client should redirect here to enter card details. */
  redirectUrl?: string;
}

export interface AvailableSlot {
  time: string;
  period: "morning" | "afternoon" | "evening";
}

export interface DayAvailability {
  date: string;
  weekday: number;
  hasSlots: boolean;
}

export interface DaySlots {
  slots: AvailableSlot[];
  /** Terms §4 — the session length the slots were computed for. */
  durationMinutes: number;
}

/** What the patient adds to a booking beyond the slot and the price. */
export interface BookingOptionsInput {
  /** Terms §11.1 — ticked "I've read and accept the venue's terms"; required at a spa. */
  spaTermsAccepted?: boolean;
  /** Terms §4 — present when the treatment is for a minor. */
  minor?: MinorBookingInput | null;
}


export async function fetchPractitionerAvailability(practitionerId: string, startDate: string, endDate: string) {
  const supabase = await createClient();
  const admin = createAdminClient();

  // Get weekly schedule
  const { data: weeklySlots } = await supabase
    .from("practitioner_availability")
    .select("weekday, start_time, end_time")
    .eq("practitioner_id", practitionerId)
    .order("weekday")
    .order("start_time");

  // Get blocked dates in range
  const { data: blockedDates } = await supabase
    .from("availability_blocks")
    .select("blocked_date")
    .eq("practitioner_id", practitionerId)
    .gte("blocked_date", startDate)
    .lte("blocked_date", endDate);

  // Get existing bookings in range
  const { data: existingBookings } = await admin
    .from("bookings")
    .select("scheduled_date, scheduled_time")
    .eq("practitioner_id", practitionerId)
    .gte("scheduled_date", startDate)
    .lte("scheduled_date", endDate)
    .in("status", ["requested", "pending_practitioner_approval", "confirmed"]);

  // #35 — busy times mirrored from the therapist's linked Google Calendar.
  const { data: busyRowsInRange } = await supabase
    .from("practitioner_busy_windows")
    .select("busy_date, start_time, end_time")
    .eq("practitioner_id", practitionerId)
    .gte("busy_date", startDate)
    .lte("busy_date", endDate);

  const busyByDate = new Map<string, BusyWindow[]>();
  for (const w of (busyRowsInRange ?? []) as {
    busy_date: string;
    start_time: string;
    end_time: string;
  }[]) {
    const list = busyByDate.get(w.busy_date) ?? [];
    list.push({ startTime: w.start_time, endTime: w.end_time });
    busyByDate.set(w.busy_date, list);
  }

  const blocked = new Set((blockedDates ?? []).map((b: { blocked_date: string }) => b.blocked_date));
  const booked = new Set(
    (existingBookings ?? []).map(
      (b: { scheduled_date: string; scheduled_time: string }) => `${b.scheduled_date}_${b.scheduled_time}`
    )
  );

  return {
    weeklySlots: weeklySlots ?? [],
    blockedDates: blocked,
    bookedSlots: booked,
    busyByDate,
  };
}

/**
 * The session length a slot request is for — Terms §4. The chosen treatment
 * type's approved length; a booking being moved keeps its own snapshot (and
 * doesn't collide with itself); with neither, the 55-minute default. Resolved
 * here, never taken from the client.
 */
async function resolveSession(
  practitionerId: string,
  { treatmentTypeId, rescheduleBookingId }: SlotRequestOptions
): Promise<{ minutes: number; excludeBookingId: string | null }> {
  const admin = createAdminClient();

  if (rescheduleBookingId) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { data: booking } = await admin
      .from("bookings")
      .select("patient_id, practitioner_id, duration_minutes")
      .eq("id", rescheduleBookingId)
      .maybeSingle();
    if (user && booking?.patient_id === user.id && booking.practitioner_id === practitionerId) {
      return {
        minutes: sessionMinutes(booking.duration_minutes),
        excludeBookingId: rescheduleBookingId,
      };
    }
  }

  if (treatmentTypeId) {
    const { data: block } = await admin
      .from("practitioner_treatment_types")
      .select("practitioner_id, status, duration_minutes")
      .eq("id", treatmentTypeId)
      .maybeSingle();
    if (block?.practitioner_id === practitionerId && block.status === "approved") {
      return { minutes: sessionMinutes(block.duration_minutes), excludeBookingId: null };
    }
  }

  return { minutes: DEFAULT_SESSION_MINUTES, excludeBookingId: null };
}

interface SlotRequestOptions {
  /** The offering the patient picked — its length decides which slots fit. */
  treatmentTypeId?: string | null;
  /** #50 — the booking being moved, when the page came from "change time". */
  rescheduleBookingId?: string | null;
}

function periodOf(time: string): AvailableSlot["period"] {
  const hour = Number(time.slice(0, 2));
  if (hour >= 17) return "evening";
  if (hour >= 12) return "afternoon";
  return "morning";
}

/**
 * Bookable start times on one date, grouped by part of day.
 *
 * #33 (nothing already past, in Israel time), #35 (Google Calendar busy time)
 * and blocked dates as before; Terms §4 adds real session lengths, so a slot is
 * offered only when the whole session fits the therapist's hours and overlaps
 * no other active booking. The same rules are enforced again in createBooking.
 */
export async function getTimeSlotsForDate(
  practitionerId: string,
  date: string,
  options: SlotRequestOptions = {}
): Promise<DaySlots> {
  const session = await resolveSession(practitionerId, options);
  const starts = await availableSessionStarts(practitionerId, date, session.minutes, {
    excludeBookingId: session.excludeBookingId,
  });
  return {
    durationMinutes: session.minutes,
    slots: starts.map((time) => ({ time, period: periodOf(time) })),
  };
}

export interface BookableDomain {
  id: string;
  name: string;
}

/**
 * The therapist's treatment types as id + name, in the viewer's language —
 * the choice offered by a therapist who has no priced offerings yet (their
 * booking falls back to the profile price). fetchPractitionerById's name list
 * comes back in database order, not in domain_ids order, so a picked name
 * can't be mapped back to its id from it; the booking went to the first id
 * whatever was picked.
 */
export async function fetchBookableDomains(practitionerId: string): Promise<BookableDomain[]> {
  const supabase = await createClient();
  const locale = (await getLocale()) as Locale;
  const { data: prac } = await supabase
    .from("practitioner_profiles")
    .select("domain_ids")
    .eq("id", practitionerId)
    .maybeSingle();
  const ids = (prac?.domain_ids as string[] | null) ?? [];
  if (ids.length === 0) return [];
  const { data: domains } = await supabase
    .from("treatment_domains")
    .select(TAXONOMY_NAME_COLUMNS)
    .in("id", ids);
  const names = localisedNameMap(domains, locale);
  return ids.flatMap((id) => {
    const name = names.get(id);
    return name ? [{ id, name }] : [];
  });
}

// Returns the patient's currently-active credit balance. Used by the booking
// summary step to decide whether to show the "use my credits" toggle.
export async function fetchActiveCreditBalance(): Promise<number> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return 0;
  const { data } = await supabase
    .from("credits")
    .select("amount")
    .eq("patient_id", user.id)
    .eq("status", "active");
  const total = (data ?? []).reduce(
    (s: number, c: { amount: string | number }) => s + Number(c.amount),
    0
  );
  return Number(total.toFixed(2));
}

export interface UsablePackage {
  id: string;
  packageName: string;
  remainingSessions: number;
  /** A type-2 package restricted to specific treatment types. */
  isSpecific: boolean;
  createdAt: string;
  /**
   * Terms §8.5 — set when a family member shared this package with the patient:
   * the holder's name. The session comes out of the holder's package.
   */
  sharedBy?: string;
}

/**
 * Packages the patient can pay this booking with — patient note P64.1.
 *
 * Ordered by the note's precedence: a specific (type-2) package that covers the
 * treatment wins over Heali All, and between two specific ones the most
 * recently purchased wins. The caller applies the first automatically and
 * offers "change package" only when there is more than one.
 */
/**
 * The specialties a booking is for — the chosen treatment-type block's, or the
 * therapist's own list when no block was chosen. Used to check a package that
 * is limited to specific specialties (admin requirements 2026-09).
 */
async function bookingSpecialtyIds(
  practitionerId: string,
  treatmentTypeId?: string | null
): Promise<string[]> {
  const admin = createAdminClient();
  if (treatmentTypeId) {
    const { data } = await admin
      .from("practitioner_treatment_types")
      .select("specialty_ids")
      .eq("id", treatmentTypeId)
      .maybeSingle();
    if (data) return (data.specialty_ids as string[]) ?? [];
  }
  const { data } = await admin
    .from("practitioner_profiles")
    .select("specialty_ids")
    .eq("id", practitionerId)
    .maybeSingle();
  return (data?.specialty_ids as string[]) ?? [];
}

/** Whether a package's specialty limit (empty = none) allows these specialties. */
function specialtiesAllowed(limit: unknown, specialties: string[]): boolean {
  const allowed = Array.isArray(limit) ? (limit as string[]) : [];
  return allowed.length === 0 || specialties.some((id) => allowed.includes(id));
}

export async function fetchUsablePackages(
  domainId: string,
  practitionerId?: string,
  treatmentTypeId?: string | null
): Promise<UsablePackage[]> {
  const supabase = await createClient();
  const locale = (await getLocale()) as Locale;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const admin = createAdminClient();
  const [{ data }, { data: catalogue }, shared] = await Promise.all([
    // `*` so the specialty limit is read once its migration has run, without
    // naming a column that might not exist yet.
    admin
      .from("patient_packages")
      .select("*")
      .eq("patient_id", user.id)
      .gt("remaining_sessions", 0),
    // English names for packages not renamed since purchase — the stored name
    // stays the source of truth; see localisedSnapshotName.
    admin.from("treatment_packages").select("id, name, name_en"),
    // Terms §8.5 — packages a family member shared with this account.
    fetchSharedPackages(user),
  ]);
  const catalogueById = new Map((catalogue ?? []).map((c) => [c.id as string, c]));
  const tPlus = shared.length > 0 ? await getTranslations("packagesPlus") : null;

  // The patient's own packages, then the ones shared with them (null holder =
  // their own). A cancelled package (Terms §9) stays for history but can't be
  // booked with.
  const candidates: { row: Record<string, unknown>; sharedBy: string | null }[] = [
    ...(data ?? []).map((row: Record<string, unknown>) => ({ row, sharedBy: null })),
    ...shared
      .filter((s) => Number(s.pkg.remaining_sessions) > 0)
      .map((s) => ({ row: s.pkg, sharedBy: s.holderName })),
  ].filter(({ row }) => !row.canceled_at);

  // Only looked up when some package actually carries a specialty limit.
  const needsSpecialties = candidates.some(
    ({ row: p }) => Array.isArray(p.specialty_ids) && p.specialty_ids.length > 0
  );
  const specialties =
    needsSpecialties && practitionerId
      ? await bookingSpecialtyIds(practitionerId, treatmentTypeId)
      : [];

  return candidates
    .filter(
      ({ row: p }) =>
        !needsSpecialties || !practitionerId || specialtiesAllowed(p.specialty_ids, specialties)
    )
    .map(({ row: p, sharedBy }) => {
      const covered = (p.domain_ids as string[]) ?? [];
      const name = localisedSnapshotName(
        p.package_name as string,
        catalogueById.get(p.package_id as string),
        locale
      );
      return {
        id: p.id as string,
        // A shared package says whose it is wherever the name is shown.
        packageName:
          sharedBy !== null && tPlus
            ? tPlus("sharedPackageName", {
                name,
                holder: sharedBy || tPlus("familyMemberFallback"),
              })
            : name,
        remainingSessions: Number(p.remaining_sessions) || 0,
        isSpecific: covered.length > 0,
        covered,
        createdAt: p.created_at as string,
        sharedBy,
      };
    })
    .filter((p) => !p.isSpecific || p.covered.includes(domainId))
    // P64.1's precedence first; between equals the patient's own package goes
    // before a shared one, then the most recent.
    .sort(
      (a, b) =>
        Number(b.isSpecific) - Number(a.isSpecific) ||
        Number(a.sharedBy !== null) - Number(b.sharedBy !== null) ||
        b.createdAt.localeCompare(a.createdAt)
    )
    .map(({ covered: _covered, sharedBy, ...rest }) =>
      sharedBy === null ? rest : { ...rest, sharedBy }
    );
}

export async function createBooking(
  practitionerId: string,
  domainId: string,
  scheduledDate: string,
  scheduledTime: string,
  priceAtBooking: number,
  applyCredits: boolean = false,
  /**
   * Which priced offering the patient chose — therapist notes #12–#23.
   *
   * Since a therapist can now list several treatment types at different
   * prices, the price MUST come from the chosen block. practitioner_profiles
   * .price is only the cheapest one (it drives the discovery filter), so
   * pricing off it would charge the patient the wrong amount the moment a
   * second block exists.
   */
  treatmentTypeId?: string,
  /**
   * Pay with a package instead of money — patient note P64.1.
   *
   * When present the session comes out of the package balance and nothing is
   * charged; the package must cover this treatment type, which is validated
   * server-side below.
   */
  patientPackageId?: string,
  /** Terms §4 / §11.1 — a spa venue's terms acceptance and minor details. */
  options: BookingOptionsInput = {}
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const tBooking = await getTranslations("booking");
  const tOptions = await getTranslations("bookingOptions");
  const supabase = await createClient();
  const admin = createAdminClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  // 10 booking attempts per user per minute — generous enough for legit
  // retries on slot conflicts, prevents scripted reservation abuse.
  const rl = await checkRateLimit({
    bucket: "booking-create",
    max: 10,
    windowSeconds: 60,
    identifier: user.id,
  });
  if (!rl.success) {
    return {
      success: false,
      error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }),
    };
  }

  // Reject blocked patients up front so they can't book a treatment.
  const { data: caller } = await supabase
    .from("users")
    .select("is_blocked, onboarding_completed")
    .eq("id", user.id)
    .single();
  if (caller?.is_blocked) {
    return { success: false, error: t("accountBlocked") };
  }
  const tGuard = await getTranslations("bookingPlus.guard");
  // PRD §5.2 / §6.1 — a Google sign-up that hasn't given consent and its
  // details yet. Middleware keeps them off the booking page; this covers a
  // direct call to the action.
  if (caller && caller.onboarding_completed === false) {
    return { success: false, error: tGuard("completeRegistration") };
  }

  // The page returns not-found for a therapist the public can't see, but the
  // action can be called directly: only an approved, published therapist who
  // isn't suspended (Agreement §18.2) takes bookings. `*` so this reads before
  // the content migration adds suspended_at.
  const { data: bookable } = await admin
    .from("practitioner_profiles")
    .select("*")
    .eq("id", practitionerId)
    .maybeSingle();
  if (
    !bookable ||
    bookable.verification_status !== "approved" ||
    bookable.is_publicly_visible !== true ||
    bookable.suspended_at
  ) {
    return { success: false, error: tGuard("practitionerUnavailable") };
  }

  // Price is server-authoritative: resolve it from the DB and ignore whatever
  // the client sent (prevents tampering).
  let listedPrice: number;
  let resolvedDomainId = domainId;
  // Terms §4 — the chosen type's approved length, snapshotted on the booking.
  let durationMinutes = DEFAULT_SESSION_MINUTES;

  if (treatmentTypeId) {
    const { data: block } = await supabase
      .from("practitioner_treatment_types")
      .select("id, price, domain_id, practitioner_id, status, duration_minutes")
      .eq("id", treatmentTypeId)
      .single();
    // Must belong to this practitioner and be approved — otherwise a patient
    // could pass another therapist's (or an unapproved) block to get its price.
    if (!block || block.practitioner_id !== practitionerId || block.status !== "approved") {
      return { success: false, error: t("treatmentTypeUnavailable") };
    }
    listedPrice = Number(block.price);
    resolvedDomainId = (block.domain_id as string) ?? domainId;
    durationMinutes = sessionMinutes(block.duration_minutes);
  } else {
    const { data: prac } = await supabase
      .from("practitioner_profiles")
      .select("price")
      .eq("id", practitionerId)
      .single();
    if (!prac) return { success: false, error: t("practitionerNotFound") };
    listedPrice = Number(prac.price);
  }

  if (!Number.isFinite(listedPrice) || listedPrice < 0) {
    return { success: false, error: t("invalidPrice") };
  }
  if (Number(priceAtBooking) !== listedPrice) {
    console.warn(
      `[createBooking] client price ${priceAtBooking} != listed ${listedPrice} (practitioner ${practitionerId})`
    );
  }

  // Terms §4 — booking for a minor. The account holder is the parent/guardian;
  // the child's details and the guardian's consent are all required, whatever
  // the form let through.
  const minor = options.minor ?? null;
  if (minor) {
    const problem = minorInputProblem(minor);
    if (problem) return { success: false, error: tOptions(`${problem}Required`) };
  }

  // Terms §11.1 — a spa venue's own terms have to be accepted to book there.
  const { data: venue } = await admin
    .from("practitioner_profiles")
    .select("is_spa")
    .eq("id", practitionerId)
    .maybeSingle();
  const isSpa = Boolean(venue?.is_spa);
  if (isSpa && options.spaTermsAccepted !== true) {
    return { success: false, error: tOptions("spaTermsRequired") };
  }

  // #32 — the patient already has a session overlapping this one, possibly
  // with a different practitioner. Block it rather than let them double-book
  // themselves. With real durations (Terms §4) that's an overlap, not an
  // exact-time match; a minor's sessions are checked against that minor's.
  const ownClash = await patientHasOverlap(user.id, scheduledDate, scheduledTime, durationMinutes, {
    minorName: minor?.name ?? null,
  });
  if (ownClash) {
    return {
      success: false,
      error: t("patientSlotClash"),
    };
  }

  // The page hides past slots, but a tab left open can still submit one.
  if (isPastSlot(scheduledDate, scheduledTime)) {
    return { success: false, error: t("invalidSelectedSlot") };
  }

  // Terms §4 — the start has to be one the booking page would offer: inside
  // the therapist's hours with room for the whole session, not on a blocked
  // day, clear of their Google Calendar and of every other active booking.
  // The page filters the same way, but that's only the UI.
  const slotProblem = await checkSessionSlot(
    practitionerId,
    scheduledDate,
    scheduledTime,
    durationMinutes
  );
  if (slotProblem) {
    return {
      success: false,
      error:
        slotProblem === "overlap"
          ? t("slotTaken")
          : slotProblem === "past" || slotProblem === "invalid"
            ? t("invalidSelectedSlot")
            : tOptions("slotUnavailable"),
    };
  }

  // Therapist Agreement §3 — Heali decides which tracks a therapist works on.
  // Paying with a package needs the packages track; paying money, the private
  // one.
  const track = trackForBooking(patientPackageId);
  if (!(await isPractitionerOnTrack(practitionerId, track))) {
    const tTracks = await getTranslations("adminPlus");
    return {
      success: false,
      error: tTracks(track === "package" ? "errors.notOnPackageTrack" : "errors.notOnPrivateTrack"),
    };
  }

  // P64.1 — package checkout validation, before anything is written.
  //
  // A type-2 package lists the treatment types it covers; booking outside them
  // has to be refused with the price, so the patient can decide to pay
  // separately. A type-1 ("Heali All") package has an empty list and skips the
  // check entirely.
  let packageToCharge: { id: string; remaining: number } | null = null;
  if (patientPackageId) {
    const { data: owned } = await admin
      .from("patient_packages")
      .select("*")
      .eq("id", patientPackageId)
      .maybeSingle();

    // The holder, or a family member they authorised (Terms §8.5). A member's
    // session still comes out of the holder's package below, while the booking
    // stays in the member's name. A cancelled package (Terms §9) is closed to
    // both.
    const mayUsePackage =
      !!owned &&
      !owned.canceled_at &&
      (owned.patient_id === user.id ||
        (await isAuthorisedFamilyMember(owned.id as string, user)));
    if (!owned || !mayUsePackage) {
      return { success: false, error: t("packageNotFound") };
    }
    if (Number(owned.remaining_sessions) <= 0) {
      return { success: false, error: t("packageNoSessionsLeft") };
    }

    const covered = (owned.domain_ids as string[]) ?? [];
    // A package can also be limited to specific specialties; the session has
    // to be for one of them.
    const specialtyLimited =
      Array.isArray(owned.specialty_ids) && (owned.specialty_ids as string[]).length > 0;
    const outsideSpecialties =
      specialtyLimited &&
      !specialtiesAllowed(
        owned.specialty_ids,
        await bookingSpecialtyIds(practitionerId, treatmentTypeId)
      );
    if ((covered.length > 0 && !covered.includes(resolvedDomainId)) || outsideSpecialties) {
      const { data: catalogueRow } = owned.package_id
        ? await admin
            .from("treatment_packages")
            .select("name, name_en")
            .eq("id", owned.package_id)
            .maybeSingle()
        : { data: null };
      return {
        success: false,
        error: t("packageNotCovering", {
          packageName: localisedSnapshotName(
            owned.package_name as string,
            catalogueRow,
            (await getLocale()) as Locale
          ),
          price: listedPrice,
        }),
      };
    }

    packageToCharge = { id: owned.id as string, remaining: Number(owned.remaining_sessions) };
  }

  // Credit application — server-authoritative. The client passes a boolean
  // intent flag; we fetch active credits oldest-first, apply up to the
  // listed price, and store the post-credit amount as price_at_booking.
  // The listed price is the whole price: nothing is added on top of it (P34,
  // QA 2026-09-28 — the summary used to add 17% VAT the patient never saw
  // explained), so what the summary shows, what is stored and what CardCom
  // charges are the same number. The last partially-consumed credit is split:
  // its existing row is marked spent at the used amount, and a new active
  // credit row is inserted with the leftover.
  let priceAfterCredit = listedPrice;
  const creditsToConsumeFully: string[] = [];
  let partialCredit:
    | { id: string; usedAmount: number; leftover: number }
    | null = null;
  let appliedCreditAmount = 0;

  // A package covers the session outright, so credits stay untouched for a
  // booking the patient isn't paying money for.
  if (applyCredits && !packageToCharge) {
    const { data: activeCredits } = await supabase
      .from("credits")
      .select("id, amount")
      .eq("patient_id", user.id)
      .eq("status", "active")
      .order("created_at", { ascending: true });

    let remaining = listedPrice;
    for (const c of activeCredits ?? []) {
      if (remaining <= 0) break;
      const amt = Number(c.amount);
      if (amt <= remaining) {
        creditsToConsumeFully.push(c.id as string);
        appliedCreditAmount += amt;
        remaining -= amt;
      } else {
        partialCredit = {
          id: c.id as string,
          usedAmount: remaining,
          leftover: Number((amt - remaining).toFixed(2)),
        };
        appliedCreditAmount += remaining;
        remaining = 0;
      }
    }
    priceAfterCredit = Math.max(0, Number((listedPrice - appliedCreditAmount).toFixed(2)));
  }

  // Create the booking (payment is mocked — goes straight to pending approval)
  //
  // Through the service role: status, price and payment columns are the
  // server's to set, so signed-in users can no longer insert bookings
  // themselves (db/migrations/2026-10-security.sql). Everything below was
  // resolved and checked above for this signed-in patient.
  const { data, error } = await admin
    .from("bookings")
    .insert({
      patient_id: user.id,
      practitioner_id: practitionerId,
      domain_id: resolvedDomainId,
      scheduled_date: scheduledDate,
      scheduled_time: scheduledTime,
      // Terms §4 — fixed at booking time, whatever the type says later.
      duration_minutes: durationMinutes,
      // Terms §11.1 — only reached at a spa once the terms were accepted.
      spa_terms_accepted_at: isSpa ? new Date().toISOString() : null,
      for_minor: Boolean(minor),
      minor_name: minor ? minor.name.trim() : null,
      minor_age: minor ? minor.age : null,
      guardian_name: minor ? minor.guardianName.trim() : null,
      guardian_consent_at: minor ? new Date().toISOString() : null,
      // A package-paid session still records the list price: that is what the
      // therapist is paid for it, and what My Income invoices on.
      price_at_booking: packageToCharge ? listedPrice : priceAfterCredit,
      status: "pending_practitioner_approval",
      // QA 2026-09-28 — every package-paid booking failed here with
      // bookingCreateFailed until 'paid' was added to the payment_status enum
      // (db/migrations/2026-09-payment-status-paid.sql, now applied).
      payment_status: packageToCharge ? "paid" : "pending",
      patient_package_id: packageToCharge?.id ?? null,
    })
    .select("id")
    .single();

  if (error) {
    // #30 — bookings_active_slot_unique is the actual lock. The SELECT above
    // narrows the common case, but two concurrent requests can both pass it;
    // the loser lands here with a unique violation rather than double-booking.
    if (error.code === "23505") {
      return { success: false, error: t("slotJustTaken") };
    }
    console.error("Create booking error:", error);
    return { success: false, error: t("bookingCreateFailed") };
  }

  // The unique index above only compares exact start times, so with real
  // durations a concurrent request at an overlapping start can pass every
  // check too. The newer of the two backs out here, before anything is
  // charged or deducted.
  if (await lostOverlapRace(practitionerId, scheduledDate, data.id)) {
    await admin.from("bookings").delete().eq("id", data.id);
    return { success: false, error: t("slotJustTaken") };
  }

  // Now that the booking row exists, consume the credits. If any of these
  // writes fail we log but don't roll back — better to have a confirmed
  // booking with an audit gap than to lose the slot. The credit walk above
  // was bounded by listedPrice so we can't over-spend.
  // P64.1 — deduct one session. Guarded on the balance we read, so two
  // concurrent bookings can't take the same last session.
  if (packageToCharge) {
    const { data: deducted } = await admin
      .from("patient_packages")
      .update({ remaining_sessions: packageToCharge.remaining - 1 })
      .eq("id", packageToCharge.id)
      .eq("remaining_sessions", packageToCharge.remaining)
      .select("id");
    if (!deducted || deducted.length === 0) {
      console.error("[createBooking] package deduction lost a race:", packageToCharge.id);
    } else {
      // Client notes 2026-10-04 (part 3) — the halfway email, once this takes
      // the package to half its sessions (lib/inngest/lifecycle-emails.ts).
      await emitLifecycleEvent({
        name: "package/session.used",
        data: { patientPackageId: packageToCharge.id, bookingId: data.id },
      });
    }
  }

  if (applyCredits && appliedCreditAmount > 0) {
    if (creditsToConsumeFully.length > 0) {
      const { error: spentErr } = await admin
        .from("credits")
        .update({ status: "used" })
        .in("id", creditsToConsumeFully);
      if (spentErr) console.error("[createBooking] credit-spent update failed:", spentErr);
    }
    if (partialCredit) {
      const { error: partialErr } = await admin
        .from("credits")
        .update({ amount: partialCredit.usedAmount, status: "used" })
        .eq("id", partialCredit.id);
      if (partialErr) console.error("[createBooking] partial-credit update failed:", partialErr);
      const { error: splitErr } = await admin.from("credits").insert({
        patient_id: user.id,
        amount: partialCredit.leftover,
        status: "active",
        source_booking_id: null,
      });
      if (splitErr) console.error("[createBooking] split-credit insert failed:", splitErr);
    }
    // price_at_booking is stored after credit, so this is the only record of
    // what a cancellation, decline or expiry has to give back. Service role:
    // the lifecycle guard trigger keeps the column out of the patient's reach.
    const { error: appliedErr } = await admin
      .from("bookings")
      .update({ applied_credit_amount: Number(appliedCreditAmount.toFixed(2)) })
      .eq("id", data.id);
    if (appliedErr) console.error("[createBooking] applied-credit record failed:", appliedErr);
  }

  // If CardCom is on, open a hosted Low Profile session so the patient
  // can enter their card. We tokenize only — the actual charge runs
  // when the practitioner approves. Until CARDCOM_ENABLED=true the
  // mock-payment behavior is preserved (booking is created as before).
  //
  // A package-paid session and a wallet-covered one both settle to ₪0, so
  // there is nothing to send to the payment provider (P45 — partial payment
  // means the patient pays only the difference, and the difference here is
  // zero).
  let redirectUrl: string | undefined;
  if (isCardcomEnabled() && !packageToCharge && priceAfterCredit > 0) {
    const siteUrl = publicSiteUrl();
    const { data: patientUserRow } = await supabase
      .from("users")
      .select("full_name, email")
      .eq("id", user.id)
      .single();

    const lp = await createLowProfile({
      amount: priceAfterCredit,
      returnValue: data.id,
      productName: tBooking("cardcomProductName"),
      successRedirectUrl: `${siteUrl}/api/cardcom/success`,
      failedRedirectUrl: `${siteUrl}/api/cardcom/failure?ReturnValue=${data.id}`,
      webHookUrl: `${siteUrl}/api/cardcom/webhook`,
      operation: "CreateTokenOnly",
      customer: {
        fullName: patientUserRow?.full_name ?? undefined,
        email: patientUserRow?.email ?? undefined,
      },
    });
    if (!lp.success) {
      // Roll the booking back so the slot reopens and the patient can retry.
      // The wallet credit it used was already spent above — hand it back first.
      if (appliedCreditAmount > 0) {
        const { error: restoreErr } = await admin.from("credits").insert({
          patient_id: user.id,
          amount: Number(appliedCreditAmount.toFixed(2)),
          source_booking_id: null,
          status: "active",
        });
        if (restoreErr) console.error("[createBooking] credit restore failed:", restoreErr);
      }
      // Service role: RLS gives patients no DELETE on bookings, so this used
      // to leave the slot taken.
      await admin.from("bookings").delete().eq("id", data.id).eq("patient_id", user.id);
      return { success: false, error: lp.error };
    }
    redirectUrl = lp.data.url;
    await admin
      .from("bookings")
      .update({ payment_low_profile_id: lp.data.lowProfileId })
      .eq("id", data.id)
      .eq("patient_id", user.id);
  }

  // Best-effort: notify the practitioner that a new booking is waiting for
  // their approval. Failure here doesn't block the booking.
  try {
    const { data: pracProfile } = await supabase
      .from("practitioner_profiles")
      .select("user_id")
      .eq("id", practitionerId)
      .single();
    if (pracProfile) {
      const [{ data: pracUser }, { data: patientUser }, { data: domain }] = await Promise.all([
        admin.from("users").select("full_name, email").eq("id", pracProfile.user_id).single(),
        admin.from("users").select("full_name").eq("id", user.id).single(),
        supabase.from("treatment_domains").select("name, name_en").eq("id", resolvedDomainId).single(),
      ]);
      // #37 — the bell stayed empty because only an email was sent. Insert the
      // in-app notification too; realtime then lights the badge immediately.
      await admin.from("notifications").insert({
        user_id: pracProfile.user_id,
        type: "new_booking",
        payload: {
          bookingId: data.id,
          patientName: patientUser?.full_name ?? "",
          domain: domain?.name ?? "",
          scheduledDate,
          scheduledTime,
        },
      });

      if (pracUser?.email) {
        // The therapist reads this, not the patient who triggered it — so both
        // the language and the treatment-type name follow the therapist's
        // stored preference, never the booker's.
        const pracLocale = await localeForUser(pracProfile.user_id);
        const { subject, html } = practitionerNewBookingEmail({
          practitionerName: pracUser.full_name ?? "",
          patientName: patientUser?.full_name ?? "",
          domain: localisedName(domain, pracLocale),
          date: scheduledDate,
          time: scheduledTime,
          // Terms §4 / §11.1 — what the therapist needs before approving.
          durationMinutes,
          minor: minor
            ? { name: minor.name.trim(), age: minor.age, guardianName: minor.guardianName.trim() }
            : null,
          atSpa: isSpa,
          locale: pracLocale,
        });
        await sendEmail({ to: pracUser.email, subject, html });
      }
    }
  } catch (err) {
    console.error("[createBooking] practitioner email failed:", err);
  }

  // The client (2026-09-11): a booking is never confirmed on the therapist's
  // behalf. It waits for them, and they — then the Heali team — are reminded
  // while it does. No-op without INNGEST_EVENT_KEY.
  try {
    await inngest.send({
      name: "booking/awaiting-approval",
      data: { bookingId: data.id, scheduledDate, scheduledTime },
    });
  } catch (err) {
    console.error("[createBooking] inngest send failed:", err);
  }

  return { success: true, bookingId: data.id, redirectUrl };
}
