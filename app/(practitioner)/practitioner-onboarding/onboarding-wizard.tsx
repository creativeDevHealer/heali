"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Spinner } from "@/components/ui/spinner";
import { StepTreatmentPricing } from "./_steps/step-treatment-pricing";
import { StepLanguages } from "./_steps/step-languages";
import { StepBank } from "./_steps/step-bank";
import { StepBio } from "./_steps/step-bio";
import { StepAgreement } from "./_steps/step-agreement";
import { StepReview } from "./_steps/step-review";
import { ONBOARDING_STEP, TOTAL_ONBOARDING_STEPS } from "./_steps/step-order";
import {
  fetchDomains,
  fetchPractitionerProfile,
  fetchSpecialties,
  fetchMyTreatmentTypes,
  fetchOnboardingBankDetails,
  type OnboardingBankDetails,
  type TreatmentTypeBlockRow,
} from "./actions";
import type { ReviewTreatmentType } from "./_steps/step-review";
import type { BioValues } from "@/lib/validations/practitioner-onboarding";
import { DEFAULT_SESSION_MINUTES } from "@/lib/availability/duration";

// Therapist notes — "Onboarding — New Step Order". Five steps now:
//   1 About · 2 Treatment Pricing · 3 Languages · 4 Agreement · 5 Review
// Specializations (#11), Credentials (#24) and Client Invoices (#25) are gone:
// all three are captured inside each treatment-type block in step 2. The
// profile photo, which the reorder dropped, now sits on step 1 (QA 2026-09-28).
//
// An approved therapist never gets here — page.tsx sends them to the profile
// (PRD §7.3). A therapist under review may: editing stays open during review.

interface Domain {
  id: string;
  name: string;
}

/** Specialty id → name for every id the blocks reference. */
async function specialtyNameMap(
  blocks: TreatmentTypeBlockRow[]
): Promise<Record<string, string>> {
  const ids = [...new Set(blocks.flatMap((b) => b.specialtyIds))];
  if (ids.length === 0) return {};
  const specs = await fetchSpecialties([], ids);
  return Object.fromEntries(specs.map((s: { id: string; name: string }) => [s.id, s.name]));
}

export function OnboardingWizard() {
  const router = useRouter();
  const tPlus = useTranslations("practitionerPlus.onboarding");

  const [isInitializing, setIsInitializing] = useState(true);
  const [currentStep, setCurrentStep] = useState<number>(ONBOARDING_STEP.about);
  const [returnToReview, setReturnToReview] = useState(false);
  const [lastFilledStep, setLastFilledStep] = useState(0);
  const [allDomains, setAllDomains] = useState<Domain[]>([]);

  // Step data
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [languages, setLanguages] = useState<string[]>([]);
  const [bankDetails, setBankDetails] = useState<OnboardingBankDetails | null>(null);
  const [bio, setBio] = useState<BioValues | null>(null);
  // What step 2 saved, plus the names its ids stand for — the review
  // screen reads these rather than the profile fields the old ten-step
  // wizard used to write.
  const [treatmentTypes, setTreatmentTypes] = useState<TreatmentTypeBlockRow[]>([]);
  const [specialtyNameById, setSpecialtyNameById] = useState<Record<string, string>>({});
  const [packageModelEnabled, setPackageModelEnabled] = useState(true);
  const [agreementSigned, setAgreementSigned] = useState(false);
  const [verificationStatus, setVerificationStatus] = useState("draft");

  // Step labels are not displayed (only the dot count is rendered), so we
  // just keep this aligned with TOTAL_ONBOARDING_STEPS.
  const stepLabels = Array.from({ length: TOTAL_ONBOARDING_STEPS });

  // Load domains + resume from saved step
  useEffect(() => {
    async function init() {
      const [domains, profile, treatmentTypes, bank] = await Promise.all([
        fetchDomains(),
        fetchPractitionerProfile(),
        fetchMyTreatmentTypes(),
        fetchOnboardingBankDetails(),
      ]);
      setBankDetails(bank);
      setAllDomains(domains);

      setTreatmentTypes(treatmentTypes);
      setSpecialtyNameById(await specialtyNameMap(treatmentTypes));

      if (profile) {
        // Resume from saved step
        setVerificationStatus((profile.verification_status as string) ?? "draft");
        setPhotoUrl((profile.profile_photo_url as string | null) || null);
        setPackageModelEnabled(
          treatmentTypes.length > 0 ? Boolean(profile.package_model_enabled) : true
        );
        setAgreementSigned(Boolean(profile.agreement_signed_at));
        if (profile.languages?.length) setLanguages(profile.languages);
        if (profile.bio) {
          setBio({
            bio: profile.bio,
            certificationDescription: profile.certification_description ?? "",
          });
        }

        // Resume at the first step with nothing saved, so logging in again
        // continues where the therapist stopped. This used to always restart
        // at step 1 and read progress off onboarding_step, which the steps
        // wrote with numbers from the retired 10-step wizard. Earlier steps
        // stay reachable from the dots above.
        const filled = [
          // "About" is done only with a photo as well as the text (#53).
          Boolean((profile.bio as string | null)?.trim()) && Boolean(profile.profile_photo_url),
          treatmentTypes.length > 0,
          ((profile.languages as string[] | null)?.length ?? 0) > 0,
          Boolean(bank?.bankName && bank.bankAccountNumber && bank.bankBranchNumber && bank.bankNumber && bank.vatStatus && bank.businessNumber),
          // saveAgreement always writes step 10; agreement_signed_at only
          // once the legal text is final.
          Boolean(profile.agreement_signed_at) || (profile.onboarding_step ?? 0) >= 10,
        ];
        const firstGap = filled.findIndex((done) => !done);
        const stepsDone = firstGap === -1 ? filled.length : firstGap;
        setLastFilledStep(stepsDone);
        setCurrentStep(Math.min(stepsDone + 1, TOTAL_ONBOARDING_STEPS));
      }

      setIsInitializing(false);
    }
    init();
  }, []);

  const progress = Math.round(
    (Math.max(currentStep, lastFilledStep) / TOTAL_ONBOARDING_STEPS) * 100
  );
  // A step opened from the review screen's Edit goes back there, not to the
  // step before it (client notes 2026-10-25: "edit should go straight to the
  // page and then let me finish").
  const goBack = () => {
    if (returnToReview && currentStep !== ONBOARDING_STEP.review) {
      setReturnToReview(false);
      setCurrentStep(ONBOARDING_STEP.review);
      return;
    }
    setReturnToReview(false);
    setCurrentStep((s) => Math.max(s - 1, 1));
  };

  // Client notes 2026-10-25 — a step change kept the scroll position of the
  // long step before it, so the next step opened with its title under the
  // sticky header. Every step starts at the top.
  useEffect(() => {
    if (!isInitializing) window.scrollTo({ top: 0 });
  }, [currentStep, isInitializing]);

  const underReview =["submitted", "pending_approval"].includes(verificationStatus);

  // Step 2 writes straight to the database, so the summary is re-read from
  // there whenever that step is left.
  const refreshTreatmentTypes = async () => {
    const blocks = await fetchMyTreatmentTypes();
    setTreatmentTypes(blocks);
    setSpecialtyNameById(await specialtyNameMap(blocks));
  };

  const reviewTreatmentTypes: ReviewTreatmentType[] = treatmentTypes.map((block) => ({
    id: block.id,
    typeName:
      allDomains.find((d) => d.id === block.domainId)?.name ??
      block.customDomainName ??
      "",
    isCustomType: !block.domainId && Boolean(block.customDomainName),
    specialtyNames: [
      ...block.specialtyIds.map((id) => specialtyNameById[id]).filter(Boolean),
      ...block.customSpecialtyNames,
    ],
    price: block.price,
    durationMinutes: block.durationMinutes ?? DEFAULT_SESSION_MINUTES,
    hasCertificate: Boolean(block.certificateUrl),
    // A cleared invoice slot is stored as "" to keep the other slots in place,
    // so only filled ones count.
    invoiceCount: block.invoiceUrls.filter(Boolean).length,
  }));

  if (isInitializing) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Progress bar */}
      <div className="h-1 w-full bg-muted/30">
        <div
          className="h-full bg-accent transition-all duration-500"
          style={{ width: `${progress}%` }}
        />
      </div>

      {/* Step indicator */}
      <div className="mx-auto mt-6 flex w-full max-w-[700px] items-center justify-center gap-1.5 px-6">
        {stepLabels.map((_, i) => {
          const stepNum = i + 1;
          const isCompleted = stepNum < currentStep || stepNum <= lastFilledStep;
          const isCurrent = stepNum === currentStep;
          const canJumpTo = stepNum <= lastFilledStep + 1;
          return (
            <div key={i} className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (canJumpTo) {
                    setReturnToReview(false);
                    setCurrentStep(stepNum);
                  }
                }}
                disabled={!canJumpTo}
                aria-label={tPlus("stepAria", { step: stepNum, total: TOTAL_ONBOARDING_STEPS })}
                aria-current={isCurrent ? "step" : undefined}
                className={`flex h-7 w-7 items-center justify-center rounded-full text-[12px] font-medium transition-colors ${
                  isCurrent
                    ? "bg-primary text-white"
                    : isCompleted
                      ? "bg-accent text-foreground"
                      : "bg-muted/20 text-muted-foreground"
                } ${canJumpTo && !isCurrent ? "cursor-pointer hover:opacity-80" : ""} ${!canJumpTo ? "cursor-not-allowed" : ""}`}
              >
                {stepNum}
              </button>
              {i < stepLabels.length - 1 && (
                <div
                  className={`h-px w-4 ${
                    stepNum <= lastFilledStep || stepNum < currentStep ? "bg-accent" : "bg-muted/30"
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* PRD §7.3 — editing stays open while the profile is under review. */}
      {underReview && (
        <p className="mx-auto mt-4 w-full max-w-[560px] px-6 text-center text-[14px] text-muted-foreground">
          {tPlus("underReviewBanner")}
        </p>
      )}

      {/* Step content */}
      <div className="mx-auto w-full max-w-[560px] flex-1 px-6 py-10">
        {currentStep === ONBOARDING_STEP.about && (
          <StepBio
            initialValues={bio}
            photoUrl={photoUrl}
            onPhotoUploaded={setPhotoUrl}
            onNext={(values) => {
              setBio(values);
              setLastFilledStep((s) => Math.max(s, ONBOARDING_STEP.about));
              setCurrentStep(returnToReview ? ONBOARDING_STEP.review : ONBOARDING_STEP.treatments);
              setReturnToReview(false);
            }}
            onBack={(values) => {
              if (values.bio !== undefined || values.certificationDescription !== undefined) {
                setBio({
                  bio: values.bio ?? bio?.bio ?? "",
                  certificationDescription:
                    values.certificationDescription ?? bio?.certificationDescription ?? "",
                });
              }
              goBack();
            }}
          />
        )}
        {currentStep === ONBOARDING_STEP.treatments && (
          <StepTreatmentPricing
            initialPackageEnabled={packageModelEnabled}
            onPackageEnabledSaved={setPackageModelEnabled}
            onNext={() => {
              void refreshTreatmentTypes();
              setLastFilledStep((s) => Math.max(s, ONBOARDING_STEP.treatments));
              setCurrentStep(returnToReview ? ONBOARDING_STEP.review : ONBOARDING_STEP.languages);
              setReturnToReview(false);
            }}
            onBack={() => {
              void refreshTreatmentTypes();
              goBack();
            }}
          />
        )}
        {currentStep === ONBOARDING_STEP.languages && (
          <StepLanguages
            initialSelected={languages}
            onNext={(langs) => {
              setLanguages(langs);
              setLastFilledStep((s) => Math.max(s, ONBOARDING_STEP.languages));
              setCurrentStep(returnToReview ? ONBOARDING_STEP.review : ONBOARDING_STEP.bank);
              setReturnToReview(false);
            }}
            onBack={(langs) => {
              setLanguages(langs);
              goBack();
            }}
          />
        )}
        {currentStep === ONBOARDING_STEP.bank && (
          <StepBank
            initialValues={bankDetails}
            onNext={(values) => {
              setBankDetails(values);
              setLastFilledStep((s) => Math.max(s, ONBOARDING_STEP.bank));
              setCurrentStep(returnToReview ? ONBOARDING_STEP.review : ONBOARDING_STEP.agreement);
              setReturnToReview(false);
            }}
            onBack={goBack}
          />
        )}
        {currentStep === ONBOARDING_STEP.agreement && (
          <StepAgreement
            onNext={() => {
              setAgreementSigned(true);
              setLastFilledStep((s) => Math.max(s, ONBOARDING_STEP.agreement));
              setCurrentStep(ONBOARDING_STEP.review);
            }}
            onBack={goBack}
          />
        )}
        {currentStep === ONBOARDING_STEP.review && (
          <StepReview
            photoUrl={photoUrl}
            treatmentTypes={reviewTreatmentTypes}
            packageModelEnabled={packageModelEnabled}
            languages={languages}
            bankDetails={bankDetails}
            bio={bio}
            agreementSigned={agreementSigned}
            underReview={underReview}
            onSubmit={() => router.push("/practitioner-onboarding/pending")}
            onBack={goBack}
            onEditStep={(step) => {
              setReturnToReview(true);
              setCurrentStep(step);
            }}
          />
        )}
      </div>
    </div>
  );
}
