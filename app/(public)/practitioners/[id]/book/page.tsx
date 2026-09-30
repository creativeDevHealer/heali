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
  fetchUsablePackages,
  type AvailableSlot,
  type UsablePackage,
} from "./actions";
import { fetchPractitionerById } from "../actions";
import { rescheduleBooking } from "@/app/(patient)/my-treatments/actions";
import { fetchPractitionerOfferings, type PractitionerOffering } from "../actions";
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

function BookingPageContent() {
  const t = useTranslations("booking");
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

  const [practitioner, setPractitioner] = useState<{
    name: string;
    price: number;
    domainNames: string[];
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
  const [selectedDomain, setSelectedDomain] = useState<string>("");
  // #12-23 — a therapist can list several priced treatment types. The chosen
  // one determines what the patient pays, so it's tracked by id, not name.
  const [offerings, setOfferings] = useState<PractitionerOffering[]>([]);
  const [selectedOfferingId, setSelectedOfferingId] = useState<string>("");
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

  const baseDate = new Date();
  baseDate.setDate(baseDate.getDate() + weekOffset * 7);
  const weekDates = getWeekDates(baseDate);

  // Load practitioner info + wallet balance (so the summary step can decide
  // whether to offer the "use credits" toggle).
  useEffect(() => {
    async function load() {
      const [p, balance, offers] = await Promise.all([
        fetchPractitionerById(practitionerId),
        fetchActiveCreditBalance(),
        fetchPractitionerOfferings(practitionerId),
      ]);
      // An unknown id, or a therapist who isn't public (RLS returns no row),
      // comes back as null. Say so instead of leaving the spinner up forever.
      if (!p) {
        setPractitionerMissing(true);
        return;
      }
      setPractitioner({
        name: p.name,
        price: p.price,
        domainNames: p.domainNames,
        domainIds: p.domainIds,
        isSpa: p.isSpa,
        spaTerms: p.spaTerms,
      });
      if (p.domainNames.length > 0) setSelectedDomain(p.domainNames[0]);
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

      // Coming back from signing in or verifying: the slot picked before is in
      // the address, so the flow resumes at the summary instead of starting
      // over at the calendar.
      const presetDate = searchParams.get("date");
      const presetTime = searchParams.get("time");
      const presetOffering = searchParams.get("offering");
      if (presetOffering) {
        setSelectedOfferingId(presetOffering);
        const offering = offers.find((o) => o.id === presetOffering);
        if (offering) setSelectedDomain(offering.treatmentType);
      }
      if (presetDate && presetTime) {
        const restored = new Date(`${presetDate}T00:00:00`);
        if (!Number.isNaN(restored.getTime())) {
          setSelectedDate(restored);
          setSelectedTime(presetTime);
          if (data.user) {
            setStep("summary");
            const domainId =
              offers.find((o) => o.id === presetOffering)?.domainId ?? p.domainIds[0] ?? "";
            if (domainId) {
              const usable = await fetchUsablePackages(
                domainId,
                practitionerId,
                presetOffering || null
              );
              setUsablePackages(usable);
              setSelectedPackageId(usable[0]?.id ?? null);
            }
          }
        }
      }
    }
    load();
  }, [practitionerId, searchParams]);

  // Load time slots when date is selected. Terms §4 — which starts fit depends
  // on the session's length, so the chosen offering (or the booking being
  // moved) goes along; the server resolves the length itself.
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
  }, [practitionerId, rescheduleId]);

  const handleDateSelect = (date: Date) => {
    setSelectedDate(date);
    loadSlots(date, selectedOfferingId);
  };

  const handleBook = async () => {
    if (!selectedDate || !selectedTime) return;
    setStep("summary");
    trackEvent("begin_checkout", { checkout_type: "booking", practitioner_id: practitionerId });

    // P64.1 — load the applicable packages when the summary opens, since the
    // treatment type isn't settled until then.
    const domainId =
      offerings.find((o) => o.id === selectedOfferingId)?.domainId ??
      practitioner?.domainIds[0] ??
      "";
    if (!domainId) return;
    const packages = await fetchUsablePackages(domainId, practitionerId, selectedOfferingId || null);
    setUsablePackages(packages);
    // A single valid package applies automatically with no selector (P64.1).
    setSelectedPackageId(packages[0]?.id ?? null);
  };

  const selectedOffering = offerings.find((o) => o.id === selectedOfferingId) ?? null;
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

    const domainId = practitioner.domainIds[0] ?? "";
    const result = await createBooking(
      practitionerId,
      domainId,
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

  // Credits deduct from the pre-VAT listed price (matches how the server applies
  // them in createBooking — see book/actions.ts). VAT is recalculated on the
  // discounted amount so the patient also saves the VAT on the credited portion.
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
              <Check className="size-10 text-white" strokeWidth={3} />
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
            returnPath={`/practitioners/${practitionerId}/book?${new URLSearchParams({
              ...(selectedDate ? { date: formatDate(selectedDate) } : {}),
              ...(selectedTime ? { time: selectedTime } : {}),
              ...(selectedOfferingId ? { offering: selectedOfferingId } : {}),
            }).toString()}`}
            onAuthenticated={() => setIsSignedIn(true)}
          />
        </div>
      </div>
    );
  }

  // Order summary screen
  if (step === "summary") {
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
                  {selectedPackageId
                    ? `${t("payWith")} ${
                        usablePackages.find((p) => p.id === selectedPackageId)?.packageName
                      }`
                    : t("payByCard")}
                  {selectedPackageId && (
                    <span className="text-[#9f9f9f] me-1">
                      (
                      {usablePackages.find((p) => p.id === selectedPackageId)?.remainingSessions}{" "}
                      {t("sessionsLeft")})
                    </span>
                  )}
                </span>
                {(usablePackages.length > 1 || selectedPackageId) && (
                  <button
                    type="button"
                    onClick={() => setShowPackagePicker((v) => !v)}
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

          {/* Use-credits toggle — only shown when patient has a positive balance
              and isn't already covering the session with a package */}
          {activeCreditBalance > 0 && !selectedPackageId && (
            <button
              type="button"
              onClick={() => setApplyCredits((v) => !v)}
              className={`w-full flex items-center justify-between rounded-[10px] border p-3 mb-4 transition-colors ${
                applyCredits
                  ? "border-accent bg-accent/10"
                  : "border-border-input bg-white hover:border-accent/40"
              }`}
            >
              <span className="text-[14px] text-black text-right">
                {t("useMyCredits")}
                <span className="text-[#9f9f9f] me-1">
                  (₪{activeCreditBalance.toFixed(2)} {t("available")})
                </span>
              </span>
              <div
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
          {!paidWithPackage && total > 0 && (
            <div className="mb-4 flex flex-col gap-2">
              <span className="text-[14px] text-black">{t("paymentMethod")}</span>
              <div className="grid grid-cols-2 gap-2">
                {PAYMENT_METHODS.map((method) => (
                  <button
                    key={method.key}
                    type="button"
                    onClick={() => setPaymentMethod(method.key)}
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
              className="flex-1 bg-accent text-black h-[48px] text-[16px]"
            >
              {/* P45 — the CTA states the amount, so there's no surprise */}
              {isBooking ? (
                <Spinner size="sm" />
              ) : paidWithPackage ? (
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
              price. Hidden when there's only one: nothing to choose. */}
          {offerings.length > 1 ? (
            <div className="mb-5 flex flex-col gap-2">
              <label className="text-[14px] font-medium text-black">{t("treatmentType")}</label>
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
          ) : practitioner.domainNames.length > 1 ? (
            <div className="mb-5">
              <select
                value={selectedDomain}
                onChange={(e) => setSelectedDomain(e.target.value)}
                className="w-full h-[50px] rounded-[10px] border border-border-input bg-white px-3 text-[14px]"
              >
                {practitioner.domainNames.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
          ) : null}

          {/* Week navigation */}
          <div className="flex items-center justify-between mb-4">
            <button onClick={() => setWeekOffset((w) => w + 1)} aria-label={tOptions("nextWeek")}>
              <ChevronLeft className="size-6 text-black" aria-hidden="true" />
            </button>
            <span className="text-[14px] text-black">
              {formatDateDisplay(weekDates[0], locale)} — {formatDateDisplay(weekDates[6], locale)}
            </span>
            <button
              onClick={() => setWeekOffset((w) => Math.max(w - 1, 0))}
              aria-label={tOptions("previousWeek")}
            >
              <ChevronRight className="size-6 text-black" aria-hidden="true" />
            </button>
          </div>

          {/* Day strip */}
          <div className="grid grid-cols-7 gap-1 mb-6">
            {weekDates.map((date, i) => {
              const isSelected = selectedDate && formatDate(date) === formatDate(selectedDate);
              const isPast = date < new Date(new Date().setHours(0, 0, 0, 0));
              return (
                <button
                  key={i}
                  onClick={() => !isPast && handleDateSelect(date)}
                  disabled={isPast}
                  className={`flex flex-col items-center gap-1 py-2 rounded-[10px] transition-colors ${
                    isSelected
                      ? "bg-[#e0ffed] border border-[#13d464]"
                      : isPast
                        ? "opacity-40"
                        : "hover:bg-muted/10"
                  }`}
                >
                  <span className="text-[12px] text-black/80">
                    {date.toLocaleDateString(dateLocale(locale), { weekday: "short" })}
                  </span>
                  <span className={`text-[14px] font-medium ${isSelected ? "text-[#13d464]" : "text-black"}`}>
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
                      icon={<Sun className="size-5 text-[#f5a623]" />}
                      slots={morningSlots}
                      selected={selectedTime}
                      onSelect={setSelectedTime}
                    />
                  )}
                  {afternoonSlots.length > 0 && (
                    <TimeSlotGroup
                      label={t("afternoon")}
                      icon={<Cloud className="size-5 text-[#f5a623]" />}
                      slots={afternoonSlots}
                      selected={selectedTime}
                      onSelect={setSelectedTime}
                    />
                  )}
                  {eveningSlots.length > 0 && (
                    <TimeSlotGroup
                      label={t("evening")}
                      icon={<Moon className="size-5 text-[#9f9f9f]" />}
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
    <div>
      <div className="flex items-center gap-2 mb-2">
        {icon}
        <span className="text-[14px] text-black">{label}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {slots.map((slot) => (
          <button
            key={slot.time}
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
