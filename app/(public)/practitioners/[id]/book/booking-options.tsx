"use client";

import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useUser } from "@/lib/user-context";
import {
  MINOR_MAX_AGE,
  isValidMinorAge,
  minorInputProblem,
  mustArriveAccompanied,
  type MinorBookingInput,
} from "@/lib/bookings/minor";

/**
 * The booking summary's extra sections — Terms of Use §4 (a treatment for a
 * minor) and §11.1 (a spa venue's own terms). Kept out of page.tsx so the
 * summary only has to place them.
 */

/** The minor section's form state; the age stays a string while it's typed. */
export interface MinorDraft {
  enabled: boolean;
  name: string;
  age: string;
  guardianName: string;
  consent: boolean;
}

export const emptyMinorDraft: MinorDraft = {
  enabled: false,
  name: "",
  age: "",
  guardianName: "",
  consent: false,
};

function parseAge(age: string): number {
  return age.trim() === "" ? NaN : Number(age);
}

/** The draft as createBooking takes it, or null when the booking is for the account holder. */
export function toMinorInput(draft: MinorDraft): MinorBookingInput | null {
  if (!draft.enabled) return null;
  return {
    name: draft.name.trim(),
    age: parseAge(draft.age),
    guardianName: draft.guardianName.trim(),
    guardianConsent: draft.consent,
  };
}

/**
 * The bookingOptions key of the first thing still missing, or null. The same
 * rules createBooking enforces — checked here only to answer without a
 * round trip.
 */
export function bookingOptionsProblem(
  draft: MinorDraft,
  isSpa: boolean,
  spaTermsAccepted: boolean
): string | null {
  const minor = toMinorInput(draft);
  if (minor) {
    const problem = minorInputProblem(minor);
    if (problem) return `${problem}Required`;
  }
  if (isSpa && !spaTermsAccepted) return "spaTermsRequired";
  return null;
}

/** A tickable row in the style of the summary's "use my credits" toggle. */
function CheckRow({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        "flex w-full items-start gap-3 rounded-[10px] border p-3 text-start transition-colors",
        checked ? "border-accent bg-accent/10" : "border-border-input bg-white hover:border-accent/40"
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-[6px] border-2",
          checked ? "border-accent bg-accent" : "border-border-input"
        )}
      >
        {checked && <Check className="size-3.5 text-black" strokeWidth={3} />}
      </span>
      <span className="text-[14px] text-black">{children}</span>
    </button>
  );
}

/**
 * Terms §4 — "this treatment is for a minor". Accounts stay 18+, so the
 * account holder books as the parent/guardian: the child's name and age, the
 * guardian's name (prefilled with the account holder's) and their consent.
 */
export function MinorBookingFields({
  draft,
  setDraft,
}: {
  draft: MinorDraft;
  setDraft: React.Dispatch<React.SetStateAction<MinorDraft>>;
}) {
  const t = useTranslations("bookingOptions");
  const { profile } = useUser();
  const age = parseAge(draft.age);

  return (
    <div className="mb-4 flex flex-col gap-3">
      <CheckRow
        checked={draft.enabled}
        onChange={(enabled) =>
          setDraft((d) => ({
            ...d,
            enabled,
            // The account holder is the guardian unless they say otherwise.
            guardianName: d.guardianName || profile?.fullName || "",
          }))
        }
      >
        {t("forMinorToggle")}
      </CheckRow>

      {draft.enabled && (
        <div className="flex flex-col gap-3 rounded-[10px] border border-border-input bg-[#f9f9f9] p-3">
          <p className="text-[13px] text-muted-foreground">{t("forMinorIntro")}</p>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="minorName" className="text-[14px] font-medium text-foreground">
              {t("minorNameLabel")}
            </label>
            <Input
              id="minorName"
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              autoComplete="off"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="minorAge" className="text-[14px] font-medium text-foreground">
              {t("minorAgeLabel")}
            </label>
            <Input
              id="minorAge"
              type="number"
              inputMode="numeric"
              min={0}
              max={MINOR_MAX_AGE}
              step={1}
              value={draft.age}
              onChange={(e) => setDraft((d) => ({ ...d, age: e.target.value }))}
              className="max-w-[120px]"
            />
            {isValidMinorAge(age) && (
              <p className="rounded-[8px] bg-[#FFF4D6] px-3 py-2 text-[13px] text-[#9A6700]">
                {mustArriveAccompanied(age) ? t("underSixteenNotice") : t("sixteenPlusNotice")}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="guardianName" className="text-[14px] font-medium text-foreground">
              {t("guardianNameLabel")}
            </label>
            <Input
              id="guardianName"
              value={draft.guardianName}
              onChange={(e) => setDraft((d) => ({ ...d, guardianName: e.target.value }))}
            />
          </div>

          <CheckRow
            checked={draft.consent}
            onChange={(consent) => setDraft((d) => ({ ...d, consent }))}
          >
            {t("guardianConsent")}
          </CheckRow>
        </div>
      )}
    </div>
  );
}

/**
 * Terms §11.1 — at a spa, the venue's own terms (and cancellation conditions)
 * apply on top of Heali's, and the patient has to accept them to book.
 */
export function SpaTermsConsent({
  terms,
  accepted,
  onChange,
}: {
  terms: string;
  accepted: boolean;
  onChange: (accepted: boolean) => void;
}) {
  const t = useTranslations("bookingOptions");
  return (
    <div className="mb-4 flex flex-col gap-2">
      <span className="text-[14px] font-medium text-black">{t("venueTermsTitle")}</span>
      {/* The checkbox is required at every spa, so it stays even if the
          venue's text is missing; the text box doesn't. */}
      {terms && (
        <>
          <p className="text-[13px] text-muted-foreground">{t("venueTermsIntro")}</p>
          <div className="max-h-[180px] overflow-y-auto whitespace-pre-line rounded-[10px] border border-border-input bg-[#f9f9f9] p-3 text-[13px] text-[#575757]">
            {terms}
          </div>
        </>
      )}
      <p className="text-[13px] text-[#9A6700]">{t("venueCancellationNote")}</p>
      <CheckRow checked={accepted} onChange={onChange}>
        {t("acceptVenueTerms")}
      </CheckRow>
    </div>
  );
}
