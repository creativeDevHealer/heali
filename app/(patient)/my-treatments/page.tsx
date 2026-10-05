"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  Calendar,
  CalendarPlus,
  Clock,
  MapPin,
  Timer,
  Wallet,
  X,
  RotateCw,
  Star,
} from "lucide-react";
import { generateGoogleCalendarLink, generateWazeLink } from "@/lib/utils/calendar-link";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shared/empty-state";
import { BookingLifecycleBadge } from "@/components/shared/booking-lifecycle-badge";
import { MinorBookingDetails } from "@/components/shared/minor-booking-details";
import { NARROW_COLUMN, PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";
import { toast } from "sonner";
import { initialsOf } from "@/lib/utils/names";
import { fetchMyBookings, cancelBooking, type BookingItem } from "./actions";
import { CancelBookingDialog } from "./cancel-booking-dialog";
import { StartConversationButton } from "@/components/messaging/start-conversation-button";

type MyBookings = Awaited<ReturnType<typeof fetchMyBookings>>;

// Labels are keys into the `patient.myTreatments` namespace, resolved at render.
const TABS = [
  { key: "active", labelKey: "tabActive" },
  { key: "completed", labelKey: "tabCompleted" },
  { key: "canceled", labelKey: "tabCanceled" },
] as const;

// The 1–5 star scale reuses the survey wording so a rating means the same
// thing wherever the patient gives it.
const RATING_LABEL_KEYS = [
  "ratingVeryBad",
  "ratingPoor",
  "ratingAverage",
  "ratingVeryGood",
  "ratingExcellent",
] as const;

type TabKey = typeof TABS[number]["key"];

export default function MyTreatmentsPage() {
  const t = useTranslations("patient.myTreatments");
  const tLife = useTranslations("bookingLifecycle.myTreatments");
  const tSurvey = useTranslations("surveyScan");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<TabKey>("active");
  const [cancelTarget, setCancelTarget] = useState<BookingItem | null>(null);
  // The server says the cancellation is now a late one (the page was opened
  // before the 24-hour mark) — the dialog switches to the charged wording.
  const [lateForced, setLateForced] = useState(false);
  const [rateTarget, setRateTarget] = useState<BookingItem | null>(null);
  const [rating, setRating] = useState(0);
  const [ratingComment, setRatingComment] = useState("");
  const [isSubmittingRating, setIsSubmittingRating] = useState(false);

  // CardCom sends the patient back here with ?payment=failed when a Low Profile
  // session fails or they abandon it. Without this the booking is quietly
  // canceled and they are returned to a list that looks unchanged.
  const router = useRouter();
  const searchParams = useSearchParams();
  const paymentResult = searchParams.get("payment");
  useEffect(() => {
    if (paymentResult !== "failed") return;
    toast.error(t("paymentFailed"));
    // Clear it so a refresh doesn't show the same message again.
    router.replace("/my-treatments");
  }, [paymentResult, router, t]);

  const { data, isLoading } = useQuery({
    queryKey: ["my-bookings"],
    queryFn: fetchMyBookings,
  });

  const closeCancel = () => {
    setCancelTarget(null);
    setLateForced(false);
  };

  const { mutate: doCancel, isPending: isCanceling } = useMutation({
    mutationFn: (args: { booking: BookingItem; reason: string; acceptLateCharge: boolean }) =>
      cancelBooking(args.booking.id, args.reason, { acceptLateCharge: args.acceptLateCharge }),
    // The card moves to the cancelled tab straight away; the server's answer
    // confirms it or puts it back.
    onMutate: async ({ booking, acceptLateCharge }) => {
      await queryClient.cancelQueries({ queryKey: ["my-bookings"] });
      const previous = queryClient.getQueryData<MyBookings>(["my-bookings"]);
      if (previous) {
        const moved: BookingItem = {
          ...booking,
          status: "canceled",
          canCancel: false,
          canReschedule: false,
          isPendingApproval: false,
          approvalDeadline: null,
          lifecycle: acceptLateCharge ? "late_canceled" : booking.lifecycle,
        };
        queryClient.setQueryData<MyBookings>(["my-bookings"], {
          ...previous,
          active: previous.active.filter((b) => b.id !== booking.id),
          canceled: [moved, ...previous.canceled],
        });
      }
      return { previous };
    },
    // cancelBooking can throw rather than return — an expired session, or a
    // misconfigured CardCom. Without this the dialog just sits there.
    onError: (err, _args, context) => {
      console.error("[cancelBooking]", err);
      if (context?.previous) queryClient.setQueryData(["my-bookings"], context.previous);
      toast.error(tCommon("error"));
      closeCancel();
    },
    onSuccess: (result, { acceptLateCharge }, context) => {
      if (result.success) {
        // Not `patient.myTreatments.cancelSuccess`: it promised a wallet credit,
        // which is only one of the ways a refund can go.
        toast.success(acceptLateCharge ? tLife("lateCancelSuccess") : tLife("cancelSuccess"));
        // Refunds, credit and the package balance are settled on the server,
        // so the list and the wallet are read back rather than guessed.
        queryClient.invalidateQueries({ queryKey: ["my-bookings"] });
        // #54 — the wallet is its own query. Without this the balance kept
        // showing the pre-cancellation figure until a hard reload.
        queryClient.invalidateQueries({ queryKey: ["wallet"] });
        closeCancel();
        return;
      }
      if (context?.previous) queryClient.setQueryData(["my-bookings"], context.previous);
      if (result.requiresLateConfirmation) {
        // Keep the dialog open, now with the late-cancellation warning.
        setLateForced(true);
        toast.error(result.error);
        return;
      }
      toast.error(result.error);
      closeCancel();
    },
  });

  const bookings = data?.[activeTab] ?? [];
  const counts = {
    active: data?.active.length ?? 0,
    completed: data?.completed.length ?? 0,
    canceled: data?.canceled.length ?? 0,
  };

  return (
    <div className="min-h-screen bg-[#fafafa]">
      <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
        <div className={NARROW_COLUMN}>
        {/* Header */}
        <div className="mb-6">
          <h1 className="text-[24px] md:text-[30px] font-semibold text-black">{t("title")}</h1>
          <p className="mt-1 text-[16px] font-light text-[#9f9f9f]">
            {t("subtitle")}
          </p>
        </div>

        {/* Tabs */}
        <div className="flex rounded-[10px] bg-white p-[6px] mb-6 w-full max-w-[849px]">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              aria-pressed={activeTab === tab.key}
              className={`flex-1 py-2.5 rounded-[8px] text-[16px] md:text-[18px] tracking-[-0.36px] transition-colors ${
                activeTab === tab.key
                  ? "bg-accent font-normal text-black"
                  : "font-light text-black"
              }`}
            >
              {t(tab.labelKey)} ({counts[tab.key]})
            </button>
          ))}
        </div>

        {/* Loading */}
        {isLoading && (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        )}

        {/* Bookings list */}
        {!isLoading && bookings.length > 0 && (
          <div className="flex flex-col gap-4">
            {bookings.map((booking) => (
              <BookingCard
                key={booking.id}
                booking={booking}
                tab={activeTab}
                onCancel={() => setCancelTarget(booking)}
                onRate={() => { setRateTarget(booking); setRating(0); setRatingComment(""); }}
              />
            ))}
          </div>
        )}

        {/* Empty state */}
        {!isLoading && bookings.length === 0 && (
          <EmptyState
            title={activeTab === "active" ? t("emptyActive") : activeTab === "completed" ? t("emptyCompleted") : t("emptyCanceled")}
            description={t("emptyDescription")}
          />
        )}

        {/* Rating modal */}
        {rateTarget && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="w-full max-w-[560px] rounded-[16px] bg-white p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-[22px] font-semibold text-black">
                  {tSurvey("experienceWith", { name: rateTarget.practitionerName })}
                </h2>
                <button
                  type="button"
                  onClick={() => setRateTarget(null)}
                  aria-label={tCommon("close")}
                >
                  <X className="size-5 text-muted-foreground" aria-hidden="true" />
                </button>
              </div>

              <div className="flex gap-3 mb-6">
                {[5, 4, 3, 2, 1].map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setRating(value)}
                    aria-pressed={rating === value}
                    className={`flex flex-col items-center gap-1 flex-1 py-3 rounded-[8px] border transition-colors ${
                      rating === value ? "border-[#f5a623] bg-[#fff8e7]" : "border-[#cddbdb] hover:bg-muted/5"
                    }`}
                  >
                    <Star
                      aria-hidden="true"
                      className={`size-8 ${rating === value ? "fill-[#f5a623] text-[#f5a623]" : "fill-gray-200 text-gray-200"}`}
                    />
                    <span className="text-[12px] text-black">
                      {tSurvey(RATING_LABEL_KEYS[value - 1])}
                    </span>
                  </button>
                ))}
              </div>

              <textarea
                value={ratingComment}
                onChange={(e) => setRatingComment(e.target.value)}
                placeholder={tSurvey("commentPlaceholder")}
                aria-label={tSurvey("commentPlaceholder")}
                className="w-full min-h-[120px] rounded-[10px] border border-[#cddbdb] px-3 py-2 text-[14px] resize-none mb-4"
              />

              <button
                onClick={async () => {
                  if (rating === 0) { toast.error(tSurvey("errorSelectRating")); return; }
                  setIsSubmittingRating(true);
                  const { submitReview } = await import("@/app/(public)/survey/[bookingId]/actions");
                  const result = await submitReview(rateTarget.id, rating, ratingComment, false);
                  if (result.success) { toast.success(t("ratingSuccess")); setRateTarget(null); }
                  else toast.error(result.error);
                  setIsSubmittingRating(false);
                }}
                disabled={isSubmittingRating || rating === 0}
                className="w-full h-[48px] rounded-[8px] bg-accent text-[16px] text-black disabled:opacity-50"
              >
                {isSubmittingRating ? t("submitting") : tSurvey("submitRating")}
              </button>
            </div>
          </div>
        )}

        {/* Cancel dialog — asks why (PRD §9.5) and, inside 24 hours of a
            confirmed session, what it costs (Terms §10.2). */}
        {cancelTarget && (
          <CancelBookingDialog
            key={cancelTarget.id}
            booking={cancelTarget}
            late={cancelTarget.lateCancel || lateForced}
            isPending={isCanceling}
            onClose={closeCancel}
            onConfirm={({ reason, acceptLateCharge }) =>
              doCancel({ booking: cancelTarget, reason, acceptLateCharge })
            }
          />
        )}
        </div>
      </div>
    </div>
  );
}

function BookingCard({
  booking,
  tab,
  onCancel,
  onRate,
}: {
  booking: BookingItem;
  tab: TabKey;
  onCancel?: () => void;
  onRate?: () => void;
}) {
  const t = useTranslations("patient.myTreatments");
  const tLife = useTranslations("bookingLifecycle.myTreatments");
  const tBooking = useTranslations("booking");
  const tPlus = useTranslations("bookingPlus");
  const tOptions = useTranslations("bookingOptions");
  const tLabels = useTranslations("actionLabels");
  // The request lapsed or the therapist cancelled — the patient did nothing
  // wrong, so the way forward is someone else for the same treatment.
  const needsAnotherTherapist =
    booking.lifecycle === "expired" || booking.lifecycle === "practitioner_canceled";
  const discoveryHref = booking.bookingDomainId
    ? `/discovery?domainId=${booking.bookingDomainId}`
    : "/discovery";
  // PRD §9.4 — "Add to Google Calendar" once the therapist has confirmed it.
  // A request still waiting on them isn't an appointment yet (the client,
  // 2026-09: the booked screen stopped offering the calendar for that reason).
  const calendarLink =
    tab === "active" && booking.status === "confirmed"
      ? (() => {
          const domain = booking.domain || tLabels("treatmentFallback");
          return generateGoogleCalendarLink({
            title: tLabels("calendarTitle", { domain, practitioner: booking.practitionerName }),
            date: booking.scheduledDate,
            time: booking.scheduledTime,
            durationMinutes: booking.durationMinutes,
            location: booking.location || undefined,
            description: tLabels("calendarDescription", {
              domain,
              practitioner: booking.practitionerName,
            }),
          });
        })()
      : null;

  return (
    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 rounded-[10px] border border-[#cddbdb] bg-white px-4 sm:px-5 py-4">
      {/* Practitioner info */}
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <div className="relative size-[70px] sm:size-[90px] rounded-[10px] overflow-hidden shrink-0" style={{ background: "linear-gradient(to bottom, #ebecec 4%, white 120%)" }}>
          {booking.practitionerImage ? (
            <Image src={booking.practitionerImage} alt={booking.practitionerName} fill className="object-cover" />
          ) : (
            <div
              aria-hidden
              className="flex h-full w-full items-center justify-center text-[24px] font-semibold text-primary"
            >
              {initialsOf(booking.practitionerName)}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className={`text-[12px] ${tab === "canceled" ? "text-destructive" : "text-[#9f9f9f]"}`}>
              {tab === "canceled"
                ? t("canceledOrderNumber", { number: booking.orderNumber })
                : t("orderNumber", { number: booking.orderNumber })}
            </p>
            {/* #52 — waiting on the therapist. Never confirmed on their behalf;
                unanswered after 24 hours it lapses (Terms §5.2). */}
            {booking.isPendingApproval && tab === "active" && (
              <span className="inline-flex items-center rounded-full bg-[#FFF4D6] px-2.5 py-0.5 text-[12px] font-medium text-[#9A6700]">
                {t("pendingApproval")}
              </span>
            )}
            <BookingLifecycleBadge label={booking.lifecycle} />
          </div>
          {booking.isPendingApproval && tab === "active" && booking.approvalDeadline && (
            <p className="text-[12px] text-[#9A6700]">
              {tLife("approvalDeadline", booking.approvalDeadline)}
            </p>
          )}
          {tab === "canceled" && booking.lifecycle === "expired" && (
            <p className="text-[12px] text-muted-foreground">{tLife("expiredNote")}</p>
          )}
          {tab === "canceled" && booking.lifecycle === "practitioner_canceled" && (
            <p className="text-[12px] text-muted-foreground">{tLife("practitionerCanceledNote")}</p>
          )}
          {/* #53 — the name was plain text; it now opens the profile */}
          <Link
            href={`/practitioners/${booking.practitionerId}`}
            className="text-[18px] sm:text-[20px] font-medium text-black truncate underline-offset-2 hover:underline"
          >
            {booking.practitionerName}
          </Link>
          <p className="text-[14px] text-[#9f9f9f]">{booking.domain}</p>
          <div className="flex flex-wrap items-center gap-3 text-[13px] text-black">
            <span className="flex items-center gap-1">
              <Calendar className="size-[16px] text-accent" aria-hidden="true" />
              {booking.scheduledDate}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="size-[16px] text-accent" aria-hidden="true" />
              {booking.scheduledTime}
            </span>
            {/* Terms §4 — the session's own length */}
            <span className="flex items-center gap-1">
              <Timer className="size-[16px] text-accent" aria-hidden="true" />
              {tOptions("sessionLengthValue", { minutes: booking.durationMinutes })}
            </span>
            {/* #49 / PRD §9.4 — the clinic's address opens navigation */}
            {booking.location && (
              <a
                href={generateWazeLink(booking.location)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={tPlus("navigateWithWaze", { address: booking.location })}
                className="flex items-center gap-1 underline-offset-2 hover:underline"
              >
                <MapPin className="size-[16px] text-accent" aria-hidden="true" />
                {booking.location}
              </a>
            )}
            <span className="flex items-center gap-1">
              <Wallet className="size-[16px] text-accent" aria-hidden="true" />
              {booking.usesPackage
                ? tPlus("paidWithPackage")
                : booking.appliedCredit > 0
                  ? tPlus("paidWithCredit", {
                      price: booking.price,
                      credit: booking.appliedCredit,
                    })
                  : t("totalPaid", { price: booking.price })}
            </span>
          </div>
          {/* Terms §4 — who the session is for, and whether they come alone */}
          {booking.minor && <MinorBookingDetails minor={booking.minor} className="mt-1" />}
          {/* Terms §11.1 — the venue's own conditions apply on top of Heali's */}
          {booking.atSpa && tab === "active" && (
            <p className="text-[12px] text-[#9A6700]">{tOptions("venueCancellationNote")}</p>
          )}
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-row sm:flex-col gap-2 w-full sm:w-[160px] shrink-0">
        {tab === "active" && (
          <>
            {calendarLink && (
              <a
                href={calendarLink}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1.5 flex-1 sm:w-full h-[40px] rounded-[8px] bg-accent text-[14px] text-black"
              >
                <CalendarPlus className="size-3.5" aria-hidden="true" />
                {tPlus("addToCalendar")}
              </a>
            )}
            {/* #50 — reschedule through the practitioner's calendar. Hidden
                once used or inside 24h; the same rules are enforced in
                rescheduleBooking so this is convenience, not the guard. */}
            {booking.canReschedule && (
              <Link
                href={`/practitioners/${booking.practitionerId}/book?reschedule=${booking.id}`}
                className="flex items-center justify-center gap-1.5 flex-1 sm:w-full h-[40px] rounded-[8px] bg-[#f4f7f7] text-[14px] text-black"
              >
                <Calendar className="size-3.5" aria-hidden="true" />
                {tBooking("reschedule")}
              </Link>
            )}
            {/* Terms §10 — open until the session starts; inside the last 24
                hours of a confirmed one the dialog warns it is charged. */}
            {booking.canCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="flex items-center justify-center gap-1.5 flex-1 sm:w-full h-[40px] rounded-[8px] bg-[#ffe0e2] text-[14px] text-destructive"
              >
                <X className="size-3.5" aria-hidden="true" />
                {t("cancelTreatment")}
              </button>
            )}
            <StartConversationButton
              practitionerUserId={booking.practitionerUserId}
              className="flex items-center justify-center gap-1.5 flex-1 sm:w-full h-[40px] rounded-[8px] bg-[#f4f7f7] text-[14px] text-black"
            />
          </>
        )}
        {tab === "completed" && (
          <>
            {/* A session recorded as a no-show didn't take place, so there is
                nothing to rate. */}
            {booking.lifecycle !== "no_show" && (
              <button
                onClick={onRate}
                className="flex items-center justify-center gap-1.5 flex-1 sm:w-full h-[40px] rounded-[8px] bg-accent text-[14px] text-black"
              >
                <Star className="size-3.5" aria-hidden="true" />
                {t("rateTreatment")}
              </button>
            )}
            <Link
              href={`/practitioners/${booking.practitionerId}/book`}
              className="flex items-center justify-center gap-1.5 flex-1 sm:w-full h-[40px] rounded-[8px] bg-primary text-[14px] text-white"
            >
              <RotateCw className="size-3.5" aria-hidden="true" />
              {t("bookAgain")}
            </Link>
            <StartConversationButton
              practitionerUserId={booking.practitionerUserId}
              className="flex items-center justify-center gap-1.5 flex-1 sm:w-full h-[40px] rounded-[8px] bg-[#f4f7f7] text-[14px] text-black"
            />
          </>
        )}
        {tab === "canceled" && (
          <>
            <Link
              href={needsAnotherTherapist ? discoveryHref : "/discovery"}
              className="flex items-center justify-center gap-1.5 flex-1 sm:w-full h-[40px] rounded-[8px] bg-primary text-[14px] text-white"
            >
              <RotateCw className="size-3.5" aria-hidden="true" />
              {needsAnotherTherapist ? tLife("findAnotherTherapist") : t("bookAgain")}
            </Link>
            {/* Only when a credit was actually issued — the green box the
                wallet uses for credit, too. */}
            {booking.creditAmount > 0 && (
              <div className="flex items-center justify-center flex-1 sm:w-full h-[40px] rounded-[8px] bg-[#e0ffed] text-[14px] font-medium text-[#0d8a27]">
                {t("creditBalance", { amount: booking.creditAmount })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
