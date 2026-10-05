"use client";

import { Suspense, useState, useEffect, useCallback } from "react";
import { useRouter, useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Sun, Cloud, Moon, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import {
  getTimeSlotsForDate,
  createBooking,
  fetchActiveCreditBalance,
  fetchBookableDomains,
  fetchUsablePackages,
  type AvailableSlot,
  type BookableDomain,
  type UsablePackage,
} from "./actions";
import { fetchPractitionerById } from "../actions";
import { rescheduleBooking } from "@/app/(patient)/my-treatments/actions";
import { fetchPractitionerOfferings, type PractitionerOffering } from "../actions";
import {
  fetchWalletPackageCoverage,
  type WalletPackageCoverage,
} from "@/app/(public)/discovery/wallet-package-actions";
import { BOOKING_PACKAGE_PARAM, carriedPackageId } from "@/lib/packages/book-with-package";
import { createClient } from "@/lib/supabase/client";
import { PurchaseAuthGate } from "@/components/shared/purchase-auth-gate";
import { GA_CURRENCY, trackEvent } from "@/lib/analytics/events";
import { useLocale, useTranslations } from "next-intl";
import { DEFAULT_SESSION_MINUTES } from "@/lib/availability/duration";
import { MinorBookingDetails } from "@/components/shared/minor-booking-details";
import {
  MinorBookingFields,
  SpaTermsConsent,
  bookingOptionsProblem,
  emptyMinorDraft,
  toMinorInput,
  type MinorDraft,
} from "./booking-options";

/**
 * P45 — the offered payment methods.
 *
 * All four route through the same hosted CardCom page; which of them a
 * terminal actually accepts is a CardCom account setting, so the wallet is the
 * only one this app settles itself.
 */
const PAYMENT_METHODS = [
  { key: "card", labelKey: "creditCard" },
  { key: "bit", label: "Bit" },
  { key: "apple", label: "Apple Pay" },
  { key: "google", label: "Google Pay" },
] as const;

/** BCP-47 tag for the active UI language, used for every date the patient sees. */
function dateLocale(locale: string) {
  return locale === "he" ? "he-IL" : "en-GB";
}

function getWeekDates(baseDate: Date): Date[] {
  const dates: Date[] = [];
  const day = baseDate.getDay();
  const start = new Date(baseDate);
  start.setDate(start.getDate() - day);
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    dates.push(d);
  }
  return dates;
}

/** Which week of the day strip (0 = this one) a date falls in, so a restored date is on screen. */
function weekOffsetFor(date: Date): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((date.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
  return Math.max(0, Math.floor((days + today.getDay()) / 7));
}

/** The calendar day as the viewer sees it. toISOString() would shift to UTC
 * and give the previous day east of UTC. */
function formatDate(d: Date) {
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function formatDateDisplay(d: Date, locale: string) {
  return d.toLocaleDateString(dateLocale(locale), {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Whether a package's treatment-type limit (empty = none) lets it pay for this type. */
function coversDomain(coverage: WalletPackageCoverage, domainId: string | null): boolean {
  return coverage.domainIds.length === 0 || (domainId !== null && coverage.domainIds.includes(domainId));
}

function BookingPageContent() {
  const t = useTranslations("booking");
  const tPlus = useTranslations("bookingPlus");
  const tNav = useTranslations("nav");
  const tProfile = useTranslations("profile");
  const tOptions = useTranslations("bookingOptions");
  const tLifecycle = useTranslations("bookingLifecycle");
  const locale = useLocale();
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const practitionerId = params.id as string;
  // #50 — present when the patient came from "שינוי מועד" on /my-treatments.
  const rescheduleId = searchParams.get("reschedule");
  // Client notes 2026-10-04 (part 3) — a package the patient is redeeming,
  // carried from the discovery card or the profile: paid with when it covers
  // this therapist's treatment, silently ignored when it doesn't.
  const carriedPackage = carriedPackageId(searchParams.get(BOOKING_PACKAGE_PARAM));

  const [practitioner, setPractitioner] = useState<{
    name: string;
    price: number;
    domainIds: string[];
    /** Terms §11.1 — a spa venue, whose own terms must be accepted. */
    isSpa: boolean;
    spaTerms: string;
  } | null>(null);
  const [practitionerMissing, setPractitionerMissing] = useState(false);
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [timeSlots, setTimeSlots] = useState<AvailableSlot[]>([]);
  const [selectedTime, setSelectedTime] = useState<string>("");
  // The treatment type's display name — the chosen offering's, or the picked
  // domain's for a therapist without priced offerings.
  const [selectedDomain, setSelectedDomain] = useState<string>("");
  // #12-23 — a therapist can list several priced treatment types. The chosen
  // one determines what the patient pays, so it's tracked by id, not name.
  const [offerings, setOfferings] = useState<PractitionerOffering[]>([]);
  const [selectedOfferingId, setSelectedOfferingId] = useState<string>("");
  // Only for a therapist with no priced offerings yet: their treatment types,
  // by id, so the booking goes to the one picked.
  const [bookableDomains, setBookableDomains] = useState<BookableDomain[]>([]);
  const [selectedDomainId, setSelectedDomainId] = useState<string>("");
  const [isLoadingSlots, setIsLoadingSlots] = useState(false);
  const [step, setStep] = useState<"schedule" | "summary" | "confirmed">("schedule");
  const [isBooking, setIsBooking] = useState(false);
  const [_bookingId, setBookingId] = useState("");
  const [activeCreditBalance, setActiveCreditBalance] = useState(0);
  const [applyCredits, setApplyCredits] = useState(false);
  // P64.1 — packages that can cover this treatment, most specific first.
  const [usablePackages, setUsablePackages] = useState<UsablePackage[]>([]);
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [showPackagePicker, setShowPackagePicker] = useState(false);
  // Null until the session check resolves, so the gate never flashes for
  // someone who is in fact signed in (P44).
  const [isSignedIn, setIsSignedIn] = useState<boolean | null>(null);
  const [paymentMethod, setPaymentMethod] =
    useState<(typeof PAYMENT_METHODS)[number]["key"]>("card");
  // Terms §4 — the length the shown slots were computed for (a moved booking
  // keeps its own).
  const [slotSessionMinutes, setSlotSessionMinutes] = useState(DEFAULT_SESSION_MINUTES);
  // Terms §4 — booking for a minor; §11.1 — a spa venue's terms.
  const [minorDraft, setMinorDraft] = useState<MinorDraft>(emptyMinorDraft);
  const [spaTermsAccepted, setSpaTermsAccepted] = useState(false);
  // The package to try first when the summary opens: the one picked, else the
  // one carried in the address (part 3).
  const preferredPackageId = selectedPackageId ?? carriedPackage;

  const baseDate = new Date();
  baseDate.setDate(baseDate.getDate() + weekOffset * 7);
  const weekDates = getWeekDates(baseDate);

  // Load time slots when date is selected. Terms §4 — which starts fit depends
  // on the session's length, so the chosen offering (or the booking being
  // moved) goes along; the server resolves the length itself. Returns the
  // slots so a restored checkout can check its time is still free.
  const loadSlots = useCallback(async (date: Date, offeringId: string) => {
    setIsLoadingSlots(true);
    setSelectedTime("");
    const dateStr = formatDate(date);
    const { slots, durationMinutes } = await getTimeSlotsForDate(practitionerId, dateStr, {
      treatmentTypeId: offeringId || null,
      rescheduleBookingId: rescheduleId,
    });
    setTimeSlots(slots);
    setSlotSessionMinutes(durationMinutes);
    setIsLoadingSlots(false);
    return slots;
  }, [practitionerId, rescheduleId]);

  // What the patient can pay with — P64.1's packages and the wallet. Read when
  // the summary opens, and again once someone signs in at the gate: before
  // that there is no account to read them from, and the summary would offer a
  // package holder the card only.
  const loadCheckoutExtras = useCallback(
    async (domainId: string, offeringId: string, preferredPackageId?: string | null) => {
      const [packages, balance] = await Promise.all([
        domainId
          ? fetchUsablePackages(domainId, practitionerId, offeringId || null)
          : Promise.resolve([] as UsablePackage[]),
        fetchActiveCreditBalance(),
      ]);
      setUsablePackages(packages);
      setActiveCreditBalance(balance);
      // A single valid package applies automatically with no selector (P64.1);
      // one picked before signing in stays picked while it still applies.
      setSelectedPackageId(
        packages.find((p) => p.id === preferredPackageId)?.id ?? packages[0]?.id ?? null
      );
    },
    [practitionerId]
  );

  // Load practitioner info + wallet balance (so the summary step can decide
  // whether to offer the "use credits" toggle).
  useEffect(() => {
    async function load() {
      const [p, balance, offers, coverage] = await Promise.all([
        fetchPractitionerById(practitionerId),
        fetchActiveCreditBalance(),
        fetchPractitionerOfferings(practitionerId),
        // Null for a guest, someone else's package, or one used up.
        carriedPackage ? fetchWalletPackageCoverage(carriedPackage) : Promise.resolve(null),
      ]);
      // An unknown id, or a therapist who isn't public (RLS returns no row),
      // comes back as null. Say so instead of leaving the spinner up forever.
      if (!p) {
        setPractitionerMissing(true);
        return;
      }
      // No priced offering yet: the choice is between the profile's treatment
      // types, which need their ids (see fetchBookableDomains).
      const domains =
        offers.length === 0 && p.domainIds.length > 1
          ? await fetchBookableDomains(practitionerId)
          : [];
      setPractitioner({
        name: p.name,
        price: p.price,
        domainIds: p.domainIds,
        isSpa: p.isSpa,
        spaTerms: p.spaTerms,
      });
      if (p.domainNames.length > 0) setSelectedDomain(p.domainNames[0]);
      setBookableDomains(domains);
      if (domains.length > 0) {
        setSelectedDomainId(domains[0].id);
        setSelectedDomain(domains[0].name);
      }
      setOfferings(offers);
      // A single offering needs no choice — preselect it so the flow is
      // unchanged for the common case.
      if (offers.length > 0) {
        setSelectedOfferingId(offers[0].id);
        setSelectedDomain(offers[0].treatmentType);
      }
      setActiveCreditBalance(balance);

      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      setIsSignedIn(Boolean(data.user));

      // Coming back from signing in, verifying or Google (P40–P44, QA
      // 2026-09-28): the checkout picked before is in the address, so the flow
      // resumes at the summary — same treatment, day and time — instead of
      // asking for them again.
      const presetDate = searchParams.get("date");
      const presetTime = searchParams.get("time");
      // Redeeming a package (part 3): unless the address names a treatment,
      // start on one the package can pay for — the therapist's first type
      // may be one it doesn't cover.
      const presetOffering =
        offers.find((o) => o.id === searchParams.get("offering")) ??
        (coverage ? offers.find((o) => coversDomain(coverage, o.domainId)) : undefined);
      const presetDomain =
        domains.find((d) => d.id === searchParams.get("domain")) ??
        (coverage ? domains.find((d) => coversDomain(coverage, d.id)) : undefined);
      const offeringId = presetOffering?.id ?? offers[0]?.id ?? "";
      if (presetOffering) {
        setSelectedOfferingId(presetOffering.id);
        setSelectedDomain(presetOffering.treatmentType);
      } else if (presetDomain) {
        setSelectedDomainId(presetDomain.id);
        setSelectedDomain(presetDomain.name);
      }
      if (!presetDate || !presetTime) return;
      const restored = new Date(`${presetDate}T00:00:00`);
      if (Number.isNaN(restored.getTime())) return;

      setWeekOffset(weekOffsetFor(restored));
      setSelectedDate(restored);
      // The time may have gone while they were signing in; then they pick
      // another on the same day rather than hitting the error at the end.
      const slots = await loadSlots(restored, offeringId);
      if (!slots.some((s) => s.time === presetTime)) {
        toast.error(tPlus("restoredSlotGone"));
        return;
      }
      setSelectedTime(presetTime);
      if (data.user) {
        setStep("summary");
        const domainId =
          presetOffering?.domainId ??
          offers[0]?.domainId ??
          presetDomain?.id ??
          domains[0]?.id ??
          p.domainIds[0] ??
          "";
        await loadCheckoutExtras(domainId, offeringId, searchParams.get("package"));
      }
    }
    load();
  }, [practitionerId, searchParams, carriedPackage, loadSlots, loadCheckoutExtras, tPlus]);

  const handleDateSelect = (date: Date) => {
    setSelectedDate(date);
    loadSlots(date, selectedOfferingId);
  };

  const selectedOffering = offerings.find((o) => o.id === selectedOfferingId) ?? null;
  // The treatment type being booked: the chosen offering's; for a therapist
  // with no offerings, the picked one; else their first.
  const bookingDomainId =
    selectedOffering?.domainId || selectedDomainId || practitioner?.domainIds[0] || "";

  const handleBook = async () => {
    if (!selectedDate || !selectedTime) return;
    setStep("summary");
    trackEvent("begin_checkout", { checkout_type: "booking", practitioner_id: practitionerId });

    // P64.1 — load the applicable packages when the summary opens, since the
    // treatment type isn't settled until then. A package carried in the
    // address is preferred when it applies (part 3).
    await loadCheckoutExtras(bookingDomainId, selectedOfferingId, preferredPackageId);
  };

  // Terms §4 — shown before booking. A moved booking keeps its own length.
  const sessionMinutesShown = rescheduleId
    ? slotSessionMinutes
    : (selectedOffering?.durationMinutes ?? DEFAULT_SESSION_MINUTES);

  const handleConfirm = async () => {
    if (!selectedDate || !selectedTime || !practitioner) return;
    // Terms §4 / §11.1 — answered here without a round trip; createBooking
    // enforces the same rules.
    const optionsProblem = rescheduleId
      ? null
      : bookingOptionsProblem(minorDraft, practitioner.isSpa, spaTermsAccepted);
    if (optionsProblem) {
      toast.error(tOptions(optionsProblem));
      return;
    }
    setIsBooking(true);

    // #50 — arriving with ?reschedule=<id> moves the existing appointment
    // instead of creating a second one. Critically it does NOT go through
    // createBooking, which would charge the patient again for a treatment
    // they have already paid for.
    if (rescheduleId) {
      const result = await rescheduleBooking(
        rescheduleId,
        formatDate(selectedDate),
        selectedTime
      );
      setIsBooking(false);
      if (result.success) {
        toast.success(t("rescheduleSuccess"));
        router.push("/my-treatments");
      } else {
        toast.error(result.error);
      }
      return;
    }

    const result = await createBooking(
      practitionerId,
      bookingDomainId,
      formatDate(selectedDate),
      selectedTime,
      selectedOffering?.price ?? practitioner.price,
      applyCredits,
      selectedOfferingId || undefined,
      selectedPackageId ?? undefined,
      {
        spaTermsAccepted: practitioner.isSpa ? spaTermsAccepted : undefined,
        minor: toMinorInput(minorDraft),
      }
    );

    if (result.success) {
      trackEvent("booking_request", {
        currency: GA_CURRENCY,
        value: selectedOffering?.price ?? practitioner.price,
        paid_with: selectedPackageId ? "package" : applyCredits ? "credits" : "card",
      });
      // If CardCom is on, the server hands us a hosted payment URL.
      // Send the patient there so they can enter their card; CardCom
      // bounces them back to /api/cardcom/success once tokenized.
      if (result.redirectUrl) {
        window.location.assign(result.redirectUrl);
        return;
      }
      setBookingId(result.bookingId ?? "");
      setStep("confirmed");
    } else {
      toast.error(result.error);
    }
    setIsBooking(false);
  };

  const morningSlots = timeSlots.filter((s) => s.period === "morning");
  const afternoonSlots = timeSlots.filter((s) => s.period === "afternoon");
  const eveningSlots = timeSlots.filter((s) => s.period === "evening");

  // One price throughout (P34, QA 2026-09-28): the listed price is what the
  // summary shows, what createBooking stores and what CardCom charges —
  // nothing is added on top. Credits come off it the same way the server
  // applies them (see book/actions.ts).
  // Prices off the chosen treatment type; practitioner.price is only the
  // cheapest block and would undercharge once a therapist lists several.
  const listedPrice = selectedOffering?.price ?? practitioner?.price ?? 0;
  // A package covers the session outright, so nothing is charged and credits
  // are left alone (P64.1).
  const paidWithPackage = selectedPackageId !== null;
  const creditDiscount =
    applyCredits && !paidWithPackage ? Math.min(activeCreditBalance, listedPrice) : 0;
  const priceAfterCredit = Math.max(0, listedPrice - creditDiscount);
  const total = priceAfterCredit;
  // Nothing left to pay: a package, or wallet credit that covers the price.
  const nothingToPay = paidWithPackage || total <= 0;

  if (!practitioner) {
    if (practitionerMissing) {
      return (
        <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4">
          <p className="text-[18px] text-black">{tProfile("notFound")}</p>
          <Button asChild variant="outline">
            <Link href="/discovery">{tNav("discovery")}</Link>
          </Button>
        </div>
      );
    }
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }

  // Confirmation screen
  if (step === "confirmed") {
    const confirmedMinor = toMinorInput(minorDraft);
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="flex flex-col items-center text-center max-w-[500px]">
          <div className="size-[140px] rounded-full bg-[#e0ffed] flex items-center justify-center mb-8">
            <div className="size-[80px] rounded-full bg-accent flex items-center justify-center">
              <Check className="size-10 text-white" strokeWidth={3} aria-hidden="true" />
            </div>
          </div>
          <h1 className="text-[26px] md:text-[30px] font-bold text-black mb-4">
            {t("confirmedTitle")}
          </h1>
          <p className="text-[16px] font-light text-[#9f9f9f] mb-2">
            {t("confirmedBody", { name: practitioner.name })}
          </p>
          <p className="text-[16px] font-light text-[#9f9f9f] mb-2">
            {tOptions("sessionLengthValue", { minutes: sessionMinutesShown })}
          </p>
          {/* Terms §4 — who the session is for, and whether they come alone */}
          {confirmedMinor && (
            <MinorBookingDetails minor={confirmedMinor} className="mb-2 items-center text-[14px]" />
          )}
          <p className="text-[16px] font-light text-[#9f9f9f] mb-10">
            {t("confirmationEmail")}
          </p>
          {/* The booking is a request until the therapist approves it (client
              request, 2026-09), so this screen says so — it used to announce a
              confirmed appointment and offer "add to my calendar". The
              calendar link now arrives with the confirmation email. */}
          <div className="flex flex-col items-center gap-3 w-full max-w-[320px]">
            <button
              type="button"
              onClick={() => router.push("/my-treatments")}
              className="flex h-[48px] w-full items-center justify-center rounded-[10px] bg-accent text-[16px] text-black"
            >
              {t("myTreatments")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // P40–P44 — an unauthenticated patient who configured a booking sees the
  // registration gate over their order, not a redirect that loses it.
  if (step === "summary" && isSignedIn === false) {
    return (
      <div className="flex min-h-screen items-start justify-center bg-background px-4 py-10">
        <div className="w-full max-w-[520px] rounded-[16px] bg-white p-6 shadow-lg">
          <PurchaseAuthGate
            summaryTitle={t("orderSummary")}
            summaryLines={[
              { label: t("practitioner"), value: practitioner.name },
              { label: t("treatment"), value: selectedDomain },
              {
                label: t("when"),
                value: selectedDate
                  ? `${selectedDate.toLocaleDateString(dateLocale(locale))}, ${selectedTime}`
                  : "—",
              },
              {
                label: tOptions("sessionLength"),
                value: tOptions("minutesValue", { minutes: sessionMinutesShown }),
              },
              { label: t("price"), value: `₪${listedPrice}` },
            ]}
            // Everything the summary needs to come back to this same checkout
            // — whichever way in the patient takes (log in, verify, Google).
            returnPath={`/practitioners/${practitionerId}/book?${new URLSearchParams({
              ...(selectedDate ? { date: formatDate(selectedDate) } : {}),
              ...(selectedTime ? { time: selectedTime } : {}),
              ...(selectedOfferingId ? { offering: selectedOfferingId } : {}),
              ...(!selectedOfferingId && selectedDomainId ? { domain: selectedDomainId } : {}),
              ...(preferredPackageId ? { [BOOKING_PACKAGE_PARAM]: preferredPackageId } : {}),
            }).toString()}`}
            onAuthenticated={() => {
              // Signed in without leaving the page: the summary opens with
              // what the new session can pay with.
              setIsSignedIn(true);
              void loadCheckoutExtras(bookingDomainId, selectedOfferingId, preferredPackageId);
            }}
          />
        </div>
      </div>
    );
  }

  // Order summary screen
  if (step === "summary") {
    const selectedPackage = usablePackages.find((p) => p.id === selectedPackageId) ?? null;
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="w-full max-w-[480px] rounded-[16px] bg-white p-6 shadow-lg">
          <h2 className="text-[26px] font-semibold text-black mb-1">
            {t("treatment")} {selectedDomain}
          </h2>
          <p className="text-[16px] font-light text-[#9f9f9f] mb-4">
            {selectedDate &&
              `${selectedDate.toLocaleDateString(dateLocale(locale), {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
              })}, ${selectedTime}`}
          </p>
          {/* Terms §4 — the length is shown before the patient commits */}
          <p className="text-[14px] text-[#575757] mb-4">
            {tOptions("sessionLengthValue", { minutes: sessionMinutesShown })}
          </p>

          <div className="h-px bg-border mb-4" />

          <h3 className="text-[24px] text-black mb-4">{t("orderSummary")}</h3>

          {/* #31 — set expectations before paying: the practitioner has 24h,
              and an unanswered request lapses without a charge (Terms §5.2). */}
          <p className="rounded-[10px] bg-[#f4f7f7] p-3 text-[14px] text-[#575757] mb-4">
            {t("approvalNotice")} {tLifecycle("booking.approvalExpiryNotice")}
          </p>

          {/* Terms §4 and §11.1 — only for a new booking; a moved one keeps
              what was agreed when it was made. */}
          {!rescheduleId && (
            <>
              <MinorBookingFields draft={minorDraft} setDraft={setMinorDraft} />
              {practitioner.isSpa && (
                <SpaTermsConsent
                  terms={practitioner.spaTerms}
                  accepted={spaTermsAccepted}
                  onChange={setSpaTermsAccepted}
                />
              )}
            </>
          )}

          {/* P64.1 — pay with a package. Applied automatically when there's
              only one; "change package" appears once there are several. */}
          {usablePackages.length > 0 && (
            <div className="mb-4 rounded-[10px] border border-accent bg-accent/10 p-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-right text-[14px] text-black">
                  {selectedPackage ? `${t("payWith")} ${selectedPackage.packageName}` : t("payByCard")}
                  {selectedPackage && (
                    <span className="text-[#9f9f9f] me-1">
                      ({selectedPackage.remainingSessions} {t("sessionsLeft")})
                    </span>
                  )}
                </span>
                {(usablePackages.length > 1 || selectedPackageId) && (
                  <button
                    type="button"
                    onClick={() => setShowPackagePicker((v) => !v)}
                    aria-expanded={showPackagePicker}
                    className="shrink-0 text-[14px] text-primary hover:underline"
                  >
                    {t("changePackage")}
                  </button>
                )}
              </div>

              {showPackagePicker && (
                <div className="mt-3 flex flex-col gap-2">
                  {usablePackages.map((pkg) => (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => {
                        setSelectedPackageId(pkg.id);
                        setShowPackagePicker(false);
                      }}
                      aria-pressed={selectedPackageId === pkg.id}
                      className={`flex items-center justify-between rounded-[8px] border p-2.5 text-[14px] transition-colors ${
                        selectedPackageId === pkg.id
                          ? "border-primary bg-white font-medium text-primary"
                          : "border-border-input bg-white text-black"
                      }`}
                    >
                      <span className="text-[#9f9f9f]">{pkg.remainingSessions} {t("left")}</span>
                      <span>{pkg.packageName}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPackageId(null);
                      setShowPackagePicker(false);
                    }}
                    aria-pressed={selectedPackageId === null}
                    className={`rounded-[8px] border p-2.5 text-right text-[14px] transition-colors ${
                      selectedPackageId === null
                        ? "border-primary bg-white font-medium text-primary"
                        : "border-border-input bg-white text-black"
                    }`}
                  >
                    {t("payByCardInstead")}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Wallet credit — QA 2026-09-28: the balance is shown whichever way
              the session is paid. Paying money, it can be put towards the
              price; covered by a package, it isn't needed and says it's kept. */}
          {activeCreditBalance > 0 && !selectedPackageId && (
            <button
              type="button"
              role="checkbox"
              aria-checked={applyCredits}
              onClick={() => setApplyCredits((v) => !v)}
              className={`w-full flex items-center justify-between rounded-[10px] border p-3 mb-4 transition-colors ${
                applyCredits
                  ? "border-accent bg-accent/10"
                  : "border-border-input bg-white hover:border-accent/40"
              }`}
            >
              <span className="flex flex-col items-start gap-0.5 text-start">
                <span className="text-[14px] text-black">
                  {t("useMyCredits")}
                  <span className="text-[#9f9f9f] me-1">
                    (₪{activeCreditBalance.toFixed(2)} {t("available")})
                  </span>
                </span>
                <span className="text-[12px] text-muted-foreground">{tPlus("useCreditsHint")}</span>
              </span>
              <div
                aria-hidden="true"
                className={`size-5 rounded-[6px] border-2 flex items-center justify-center shrink-0 ${
                  applyCredits ? "border-accent bg-accent" : "border-border-input"
                }`}
              >
                {applyCredits && <Check className="size-3.5 text-black" strokeWidth={3} />}
              </div>
            </button>
          )}

          {activeCreditBalance > 0 && selectedPackageId && (
            <p className="mb-4 rounded-[10px] border border-border-input bg-muted/40 p-3 text-[14px] text-muted-foreground">
              {t("creditsKeptWithPackage", { amount: activeCreditBalance.toFixed(2) })}
            </p>
          )}

          <div className="flex flex-col gap-2 mb-4">
            <div className="flex justify-between text-[16px] font-light text-[#9f9f9f]">
              <span>₪{listedPrice}</span>
              <span>{t("totalPerTreatment")}</span>
            </div>
            {applyCredits && creditDiscount > 0 && (
              <div className="flex justify-between text-[16px] font-medium text-[#13D464]">
                <span>−₪{creditDiscount.toFixed(2)}</span>
                <span>{t("creditApplied")}</span>
              </div>
            )}
            {/* #34 — the patient sees one final price: the session price, which
                is exactly what the payment provider is asked to charge. */}
            {paidWithPackage && (
              <div className="flex justify-between text-[16px] font-medium text-[#13D464]">
                <span>{t("oneFromPackage")}</span>
                <span>{t("payment")}</span>
              </div>
            )}
            <div className="h-px bg-border my-1" />
            <div className="flex justify-between text-[18px] font-medium text-[#575757]">
              <span>{paidWithPackage ? "₪0" : `₪${total}`}</span>
              <span>{t("totalDue")}</span>
            </div>
          </div>

          {/* P45 — payment methods. Only shown when money actually changes
              hands: a package-covered session has nothing left to pay. */}
          {!nothingToPay && (
            <div className="mb-4 flex flex-col gap-2">
              <span className="text-[14px] text-black">{t("paymentMethod")}</span>
              <div className="grid grid-cols-2 gap-2">
                {PAYMENT_METHODS.map((method) => (
                  <button
                    key={method.key}
                    type="button"
                    onClick={() => setPaymentMethod(method.key)}
                    aria-pressed={paymentMethod === method.key}
                    className={`rounded-[10px] border py-2.5 text-[14px] transition-colors ${
                      paymentMethod === method.key
                        ? "border-primary bg-primary/5 font-medium text-primary"
                        : "border-border-input bg-white text-black hover:border-primary/40"
                    }`}
                  >
                    {"labelKey" in method ? t(method.labelKey) : method.label}
                  </button>
                ))}
              </div>
              {paymentMethod !== "card" && (
                <p className="text-[13px] text-muted-foreground">
                  {t("securePaymentNotice")}
                </p>
              )}
            </div>
          )}

          <div className="h-px bg-border mb-4" />

          <div className="flex gap-3">
            <Button
              onClick={handleConfirm}
              disabled={isBooking}
              aria-busy={isBooking}
              className="flex-1 bg-accent text-black h-[48px] text-[16px]"
            >
              {/* P45 — the CTA states the amount, so there's no surprise */}
              {isBooking ? (
                <Spinner size="sm" />
              ) : nothingToPay ? (
                t("confirmBooking")
              ) : (
                `${t("confirmAndPay")} — ₪${total}`
              )}
            </Button>
            <Button
              variant="secondary"
              onClick={() => setStep("schedule")}
              className="bg-[#f4f7f7] h-[48px]"
            >
              {t("back")}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Scheduling screen
  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-[520px] px-4 py-6 md:py-10">
        <div className="rounded-[16px] bg-white p-5 md:p-6 shadow-lg">
          <h1 className="text-[20px] font-medium text-black mb-1">{t("bookTreatment")}</h1>
          <p className="text-[16px] font-light text-[#9f9f9f] mb-6">
            {t("bookIntro")}
          </p>

          {/* #12-23 — pick the treatment type, since each carries its own
              price. Hidden when there's only one: nothing to choose. The
              therapist's other treatment types aren't offered next to a single
              priced offering — the booking would go to the offering anyway. */}
          {offerings.length > 1 ? (
            <div role="group" aria-label={t("treatmentType")} className="mb-5 flex flex-col gap-2">
              <span className="text-[14px] font-medium text-black">{t("treatmentType")}</span>
              {offerings.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => {
                    setSelectedOfferingId(o.id);
                    setSelectedDomain(o.treatmentType);
                    // A different length can change which times fit.
                    if (selectedDate && o.id !== selectedOfferingId) void loadSlots(selectedDate, o.id);
                  }}
                  aria-pressed={selectedOfferingId === o.id}
                  className={`flex items-center justify-between rounded-[10px] border px-4 py-3 text-[15px] transition-colors ${
                    selectedOfferingId === o.id
                      ? "border-primary bg-primary/5 font-medium text-primary"
                      : "border-border-input bg-white text-foreground hover:border-primary/40"
                  }`}
                >
                  <span className="flex flex-col items-start">
                    <span>{o.price}₪</span>
                    <span className="text-[12px] font-normal text-muted-foreground">
                      {tOptions("minutesValue", { minutes: o.durationMinutes })}
                    </span>
                  </span>
                  <span>
                    {o.treatmentType}
                    {o.specialties.length > 0 && (
                      <span className="text-muted-foreground"> · {o.specialties.join(", ")}</span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          ) : offerings.length === 0 && bookableDomains.length > 1 ? (
            <div className="mb-5">
              <select
                value={selectedDomainId}
                aria-label={t("treatmentType")}
                onChange={(e) => {
                  const domain = bookableDomains.find((d) => d.id === e.target.value);
                  if (!domain) return;
                  setSelectedDomainId(domain.id);
                  setSelectedDomain(domain.name);
                }}
                className="w-full h-[50px] rounded-[10px] border border-border-input bg-white px-3 text-[14px]"
              >
                {bookableDomains.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
          ) : null}

          {/* Week navigation */}
          <div className="flex items-center justify-between mb-4">
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w + 1)}
              aria-label={tOptions("nextWeek")}
            >
              <ChevronLeft className="size-6 text-black" aria-hidden="true" />
            </button>
            <span className="text-[14px] text-black" aria-live="polite">
              {formatDateDisplay(weekDates[0], locale)} — {formatDateDisplay(weekDates[6], locale)}
            </span>
            <button
              type="button"
              onClick={() => setWeekOffset((w) => Math.max(w - 1, 0))}
              disabled={weekOffset === 0}
              aria-label={tOptions("previousWeek")}
              className="disabled:opacity-30"
            >
              <ChevronRight className="size-6 text-black" aria-hidden="true" />
            </button>
          </div>

          {/* Day strip */}
          <div className="grid grid-cols-7 gap-1 mb-6">
            {weekDates.map((date, i) => {
              const isSelected = Boolean(selectedDate && formatDate(date) === formatDate(selectedDate));
              const isPast = date < new Date(new Date().setHours(0, 0, 0, 0));
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => !isPast && handleDateSelect(date)}
                  disabled={isPast}
                  aria-pressed={isSelected}
                  // The cell shows only "Sun" and "5"; read the whole date out.
                  aria-label={date.toLocaleDateString(dateLocale(locale), {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                  })}
                  className={`flex flex-col items-center gap-1 py-2 rounded-[10px] transition-colors ${
                    isSelected
                      ? "bg-[#e0ffed] border border-[#13d464]"
                      : isPast
                        ? "opacity-40"
                        : "hover:bg-muted/10"
                  }`}
                >
                  <span className="text-[12px] text-black/80" aria-hidden="true">
                    {date.toLocaleDateString(dateLocale(locale), { weekday: "short" })}
                  </span>
                  <span
                    className={`text-[14px] font-medium ${isSelected ? "text-[#13d464]" : "text-black"}`}
                    aria-hidden="true"
                  >
                    {date.getDate()}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Time slots */}
          {selectedDate && (
            <>
              {isLoadingSlots ? (
                <div className="flex justify-center py-6">
                  <Spinner />
                </div>
              ) : timeSlots.length === 0 ? (
                <p className="text-center text-[16px] text-muted-foreground py-6">{t("noSlots")}</p>
              ) : (
                <div className="flex flex-col gap-4 mb-6">
                  {morningSlots.length > 0 && (
                    <TimeSlotGroup
                      label={t("morning")}
                      icon={<Sun className="size-5 text-[#f5a623]" aria-hidden="true" />}
                      slots={morningSlots}
                      selected={selectedTime}
                      onSelect={setSelectedTime}
                    />
                  )}
                  {afternoonSlots.length > 0 && (
                    <TimeSlotGroup
                      label={t("afternoon")}
                      icon={<Cloud className="size-5 text-[#f5a623]" aria-hidden="true" />}
                      slots={afternoonSlots}
                      selected={selectedTime}
                      onSelect={setSelectedTime}
                    />
                  )}
                  {eveningSlots.length > 0 && (
                    <TimeSlotGroup
                      label={t("evening")}
                      icon={<Moon className="size-5 text-[#9f9f9f]" aria-hidden="true" />}
                      slots={eveningSlots}
                      selected={selectedTime}
                      onSelect={setSelectedTime}
                    />
                  )}
                </div>
              )}
            </>
          )}

          {/* Book button */}
          <Button
            onClick={handleBook}
            disabled={!selectedDate || !selectedTime}
            className="w-full h-[48px] bg-accent text-black text-[16px] disabled:opacity-50"
          >
            {t("bookTreatment")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function TimeSlotGroup({
  label,
  icon,
  slots,
  selected,
  onSelect,
}: {
  label: string;
  icon: React.ReactNode;
  slots: AvailableSlot[];
  selected: string;
  onSelect: (time: string) => void;
}) {
  return (
    <div role="group" aria-label={label}>
      <div className="flex items-center gap-2 mb-2">
        {icon}
        <span className="text-[14px] text-black">{label}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {slots.map((slot) => (
          <button
            key={slot.time}
            type="button"
            onClick={() => onSelect(slot.time)}
            aria-pressed={selected === slot.time}
            className={`px-4 py-2 rounded-[8px] border text-[14px] transition-colors ${
              selected === slot.time
                ? "bg-[#e0ffed] border-[#13d464] text-[#13d464]"
                : "border-[#dcdcdc] text-black hover:bg-muted/10"
            }`}
          >
            {slot.time}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function BookingPage() {
  // useSearchParams (#50's ?reschedule=) requires a Suspense boundary so the
  // route isn't forced into client-side rendering at build time.
  return (
    <Suspense fallback={null}>
      <BookingPageContent />
    </Suspense>
  );
}
