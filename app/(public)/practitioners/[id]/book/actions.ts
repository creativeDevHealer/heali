"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { practitionerNewBookingEmail } from "@/lib/email/templates";
import { localeForUser } from "@/lib/email/locale";
import { publicSiteUrl } from "@/lib/site-url";
import { localisedName, localisedSnapshotName } from "@/lib/taxonomy/localised";
import { isCardcomEnabled, createLowProfile } from "@/lib/payments/cardcom";
import { checkRateLimit } from "@/lib/rate-limit";
import { isSlotBusy, type BusyWindow } from "@/lib/availability/busy";
import { appNow, isPastSlot } from "@/lib/availability/app-time";
import { inngest } from "@/lib/inngest/client";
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

export async function getTimeSlotsForDate(
  practitionerId: string,
  date: string,
  weekday: number
): Promise<AvailableSlot[]> {
  const supabase = await createClient();
  const admin = createAdminClient();

  // Get weekly slots for this weekday
  const { data: slots } = await supabase
    .from("practitioner_availability")
    .select("start_time, end_time")
    .eq("practitioner_id", practitionerId)
    .eq("weekday", weekday);

  if (!slots || slots.length === 0) return [];

  // Check if date is blocked
  const { data: blocked } = await supabase
    .from("availability_blocks")
    .select("id")
    .eq("practitioner_id", practitionerId)
    .eq("blocked_date", date)
    .limit(1);

  if (blocked && blocked.length > 0) return [];

  // Get existing bookings for this date
  const { data: existingBookings } = await admin
    .from("bookings")
    .select("scheduled_time")
    .eq("practitioner_id", practitionerId)
    .eq("scheduled_date", date)
    .in("status", ["requested", "pending_practitioner_approval", "confirmed"]);

  const bookedTimes = new Set(
    (existingBookings ?? []).map((b: { scheduled_time: string }) => b.scheduled_time)
  );

  // #35 — half-hours the therapist's own Google Calendar reports as busy. A
  // therapist who books a dentist in their personal calendar stops being
  // offered for that hour here, without touching their weekly schedule.
  const { data: busyRows } = await supabase
    .from("practitioner_busy_windows")
    .select("start_time, end_time")
    .eq("practitioner_id", practitionerId)
    .eq("busy_date", date);

  const busyWindows: BusyWindow[] = (busyRows ?? []).map(
    (w: { start_time: string; end_time: string }) => ({
      startTime: w.start_time,
      endTime: w.end_time,
    })
  );

  // Generate 30-minute slots from availability ranges.
  //
  // #33 — a slot that has already passed must be blocked. When the requested
  // date is today we compute a cutoff in minutes-since-midnight and drop
  // anything at or before it; other days are unaffected.
  const timeSlots: AvailableSlot[] = [];

  // In Israel time — the server clock is UTC.
  const now = appNow();
  if (date < now.date) return [];
  const isToday = date === now.date;
  const minutesNow = now.minutes;

  for (const slot of slots) {
    const [startH, startM] = slot.start_time.split(":").map(Number);
    const [endH, endM] = slot.end_time.split(":").map(Number);
    let current = startH * 60 + startM;
    const end = endH * 60 + endM;

    while (current < end) {
      const h = Math.floor(current / 60);
      const m = current % 60;
      const timeStr = `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;

      const isPast = isToday && current <= minutesNow;

      if (!bookedTimes.has(timeStr) && !isPast && !isSlotBusy(busyWindows, timeStr)) {
        let period: "morning" | "afternoon" | "evening" = "morning";
        if (h >= 17) period = "evening";
        else if (h >= 12) period = "afternoon";

        timeSlots.push({ time: timeStr, period });
      }

      current += 30;
    }
  }

  return timeSlots.sort((a, b) => a.time.localeCompare(b.time));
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
  const [{ data }, { data: catalogue }] = await Promise.all([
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
  ]);
  const catalogueById = new Map((catalogue ?? []).map((c) => [c.id as string, c]));

  // Only looked up when some package actually carries a specialty limit.
  const needsSpecialties = (data ?? []).some(
    (p: Record<string, unknown>) => Array.isArray(p.specialty_ids) && p.specialty_ids.length > 0
  );
  const specialties =
    needsSpecialties && practitionerId
      ? await bookingSpecialtyIds(practitionerId, treatmentTypeId)
      : [];

  return (data ?? [])
    .filter(
      (p: Record<string, unknown>) =>
        !needsSpecialties || !practitionerId || specialtiesAllowed(p.specialty_ids, specialties)
    )
    .map((p: Record<string, unknown>) => {
      const covered = (p.domain_ids as string[]) ?? [];
      return {
        id: p.id as string,
        packageName: localisedSnapshotName(
          p.package_name as string,
          catalogueById.get(p.package_id as string),
          locale
        ),
        remainingSessions: Number(p.remaining_sessions) || 0,
        isSpecific: covered.length > 0,
        covered,
        createdAt: p.created_at as string,
      };
    })
    .filter((p) => !p.isSpecific || p.covered.includes(domainId))
    .sort(
      (a, b) =>
        Number(b.isSpecific) - Number(a.isSpecific) ||
        b.createdAt.localeCompare(a.createdAt)
    )
    .map(({ covered: _covered, ...rest }) => rest);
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
  patientPackageId?: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const tBooking = await getTranslations("booking");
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
    .select("is_blocked")
    .eq("id", user.id)
    .single();
  if (caller?.is_blocked) {
    return { success: false, error: t("accountBlocked") };
  }

  // Price is server-authoritative: resolve it from the DB and ignore whatever
  // the client sent (prevents tampering).
  let listedPrice: number;
  let resolvedDomainId = domainId;

  if (treatmentTypeId) {
    const { data: block } = await supabase
      .from("practitioner_treatment_types")
      .select("id, price, domain_id, practitioner_id, status")
      .eq("id", treatmentTypeId)
      .single();
    // Must belong to this practitioner and be approved — otherwise a patient
    // could pass another therapist's (or an unapproved) block to get its price.
    if (!block || block.practitioner_id !== practitionerId || block.status !== "approved") {
      return { success: false, error: t("treatmentTypeUnavailable") };
    }
    listedPrice = Number(block.price);
    resolvedDomainId = (block.domain_id as string) ?? domainId;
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

  // #32 — the patient already has something booked at this exact date/time,
  // possibly with a different practitioner. Block it rather than let them
  // double-book themselves.
  const { data: ownClash } = await admin
    .from("bookings")
    .select("id")
    .eq("patient_id", user.id)
    .eq("scheduled_date", scheduledDate)
    .eq("scheduled_time", scheduledTime)
    .in("status", ["requested", "pending_practitioner_approval", "confirmed"])
    .limit(1);
  if (ownClash && ownClash.length > 0) {
    return {
      success: false,
      error: t("patientSlotClash"),
    };
  }

  // The page hides past slots, but a tab left open can still submit one.
  if (isPastSlot(scheduledDate, scheduledTime)) {
    return { success: false, error: t("invalidSelectedSlot") };
  }

  // Validate the slot is still available
  const { data: existing } = await admin
    .from("bookings")
    .select("id")
    .eq("practitioner_id", practitionerId)
    .eq("scheduled_date", scheduledDate)
    .eq("scheduled_time", scheduledTime)
    .in("status", ["requested", "pending_practitioner_approval", "confirmed"])
    .limit(1);

  if (existing && existing.length > 0) {
    return { success: false, error: t("slotTaken") };
  }

  // Credit application — server-authoritative. The client passes a boolean
  // intent flag; we fetch active credits oldest-first, apply up to the
  // listed price, and store the post-credit amount as price_at_booking.
  // Credits deduct from the listed (pre-VAT) price to stay consistent with
  // how price_at_booking is used elsewhere in the codebase (CardCom charge,
  // confirmation email, etc.). The last partially-consumed credit is split:
  // its existing row is marked spent at the used amount, and a new active
  // credit row is inserted with the leftover.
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

    if (!owned || owned.patient_id !== user.id) {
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
  const { data, error } = await supabase
    .from("bookings")
    .insert({
      patient_id: user.id,
      practitioner_id: practitionerId,
      domain_id: resolvedDomainId,
      scheduled_date: scheduledDate,
      scheduled_time: scheduledTime,
      // A package-paid session still records the list price: that is what the
      // therapist is paid for it, and what My Income invoices on.
      price_at_booking: packageToCharge ? listedPrice : priceAfterCredit,
      status: "pending_practitioner_approval",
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
      await supabase.from("bookings").delete().eq("id", data.id);
      return { success: false, error: lp.error };
    }
    redirectUrl = lp.data.url;
    await supabase
      .from("bookings")
      .update({ payment_low_profile_id: lp.data.lowProfileId })
      .eq("id", data.id);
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
