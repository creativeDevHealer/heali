"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { StepTreatmentPricing } from "./_steps/step-treatment-pricing";
import { StepLanguages } from "./_steps/step-languages";
import { StepBio } from "./_steps/step-bio";
import { StepAgreement } from "./_steps/step-agreement";
import { StepReview } from "./_steps/step-review";
import {
  fetchDomains,
  fetchPractitionerProfile,
  fetchSpecialties,
  fetchMyTreatmentTypes,
  type TreatmentTypeBlockRow,
} from "./actions";
import type { ReviewTreatmentType } from "./_steps/step-review";
import type { BioValues } from "@/lib/validations/practitioner-onboarding";

// Therapist notes — "Onboarding — New Step Order". Five steps now:
//   1 About · 2 Treatment Pricing · 3 Languages · 4 Agreement · 5 Review
// Specializations (#11), Credentials (#24) and Client Invoices (#25) are gone:
// all three are captured inside each treatment-type block in step 2.
const TOTAL_STEPS = 5;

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

export default function PractitionerOnboardingPage() {
  const router = useRouter();

  const [isInitializing, setIsInitializing] = useState(true);
  const [currentStep, setCurrentStep] = useState(1);
  const [lastFilledStep, setLastFilledStep] = useState(0);
  const [allDomains, setAllDomains] = useState<Domain[]>([]);

  // Step data
  const [languages, setLanguages] = useState<string[]>([]);
  const [bio, setBio] = useState<BioValues | null>(null);
  // What step 2 saved, plus the names its ids stand for — the review
  // screen reads these rather than the profile fields the old ten-step
  // wizard used to write.
  const [treatmentTypes, setTreatmentTypes] = useState<TreatmentTypeBlockRow[]>([]);
  const [specialtyNameById, setSpecialtyNameById] = useState<Record<string, string>>({});
  const [agreementSigned, setAgreementSigned] = useState(false);

  // Step labels are not displayed (only the dot count is rendered), so we
  // just keep this aligned with TOTAL_STEPS to avoid hitting missing i18n keys
  // for the new client-invoices step.
  const stepLabels = Array.from({ length: TOTAL_STEPS });

  // Load domains + resume from saved step
  useEffect(() => {
    async function init() {
      const [domains, profile, treatmentTypes] = await Promise.all([
        fetchDomains(),
        fetchPractitionerProfile(),
        fetchMyTreatmentTypes(),
      ]);
      setAllDomains(domains);

      setTreatmentTypes(treatmentTypes);
      setSpecialtyNameById(await specialtyNameMap(treatmentTypes));

      if (profile) {
        // Resume from saved step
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
          Boolean((profile.bio as string | null)?.trim()),
          treatmentTypes.length > 0,
          ((profile.languages as string[] | null)?.length ?? 0) > 0,
          // saveAgreement always writes step 10; agreement_signed_at only
          // once the legal text is final.
          Boolean(profile.agreement_signed_at) || (profile.onboarding_step ?? 0) >= 10,
        ];
        const firstGap = filled.findIndex((done) => !done);
        const stepsDone = firstGap === -1 ? filled.length : firstGap;
        setLastFilledStep(stepsDone);
        setCurrentStep(Math.min(stepsDone + 1, TOTAL_STEPS));
      }

      setIsInitializing(false);
    }
    init();
  }, []);

  const progress = Math.round((Math.max(currentStep, lastFilledStep) / TOTAL_STEPS) * 100);
  const goBack = () => setCurrentStep((s) => Math.max(s - 1, 1));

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
    specialtyNames: [
      ...block.specialtyIds.map((id) => specialtyNameById[id]).filter(Boolean),
      ...block.customSpecialtyNames,
    ],
    price: block.price,
    hasCertificate: Boolean(block.certificateUrl),
    invoiceCount: block.invoiceUrls.length,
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
                onClick={() => canJumpTo && setCurrentStep(stepNum)}
                disabled={!canJumpTo}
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

      {/* Step content */}
      <div className="mx-auto w-full max-w-[560px] flex-1 px-6 py-10">
        {currentStep === 1 && (
          <StepBio
            initialValues={bio}
            onNext={(values) => {
              setBio(values);
              setCurrentStep(2);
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
        {currentStep === 2 && (
          <StepTreatmentPricing
            onNext={() => {
              void refreshTreatmentTypes();
              setCurrentStep(3);
            }}
            onBack={() => {
              void refreshTreatmentTypes();
              goBack();
            }}
          />
        )}
        {currentStep === 3 && (
          <StepLanguages
            initialSelected={languages}
            onNext={(langs) => {
              setLanguages(langs);
              setCurrentStep(4);
            }}
            onBack={(langs) => {
              setLanguages(langs);
              goBack();
            }}
          />
        )}
        {currentStep === 4 && (
          <StepAgreement onNext={() => setCurrentStep(5)} onBack={goBack} />
        )}
        {currentStep === 5 && (
          <StepReview
            treatmentTypes={reviewTreatmentTypes}
            languages={languages}
            bio={bio}
            agreementSigned={agreementSigned}
            onSubmit={() => router.push("/practitioner-onboarding/pending")}
            onBack={goBack}
            onEditStep={(step) => setCurrentStep(step)}
          />
        )}
      </div>
    </div>
  );
}
