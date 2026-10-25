"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { AlertTriangle, Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { submitForApproval, fetchPackageTrackOptions } from "../actions";
import { useQuery } from "@tanstack/react-query";
import { PACKAGE_TRACK_OPTIONS_KEY } from "@/components/practitioner/package-track-picker";
import type { BioValues } from "@/lib/validations/practitioner-onboarding";
import { useLanguageLabel } from "./step-languages";
import { ONBOARDING_STEP, REQUIRED_INVOICES } from "./step-order";
import type { OnboardingBankDetails } from "../actions";

/**
 * One treatment block as the review screen shows it, with the ids already
 * resolved to names by the wizard.
 */
export interface ReviewTreatmentType {
  id: string;
  typeName: string;
  /** A type the therapist typed in, waiting for admin like the rest (#16). */
  isCustomType: boolean;
  specialtyNames: string[];
  price: number;
  /** Terms §4 — the session length the block asks for. */
  durationMinutes: number;
  hasCertificate: boolean;
  /** Filled invoice slots only — a cleared slot is stored as "". */
  invoiceCount: number;
}

interface StepReviewProps {
  photoUrl: string | null;
  treatmentTypes: ReviewTreatmentType[];
  packageModelEnabled: boolean;
  languages: string[];
  bankDetails: OnboardingBankDetails | null;
  bio: BioValues | null;
  agreementSigned: boolean;
  /**
   * Already submitted and waiting for admin. PRD §7.3 keeps editing open
   * during review, so the therapist can come back here, but there is nothing
   * left to submit — edits are saved as they go and reviewed as they stand.
   */
  underReview: boolean;
  onSubmit: () => void;
  onBack: () => void;
  onEditStep: (step: number) => void;
}

/** Something the server would refuse the submission over, and where to fix it. */
interface MissingItem {
  key: string;
  label: string;
  step: number;
}

export function StepReview({
  photoUrl,
  treatmentTypes,
  packageModelEnabled,
  languages,
  bankDetails,
  bio,
  agreementSigned,
  underReview,
  onSubmit,
  onBack,
  onEditStep,
}: StepReviewProps) {
  const t = useTranslations("onboarding.practitioner");
  const tReview = useTranslations("practitionerPlus.review");
  const tOptions = useTranslations("bookingOptions");
  const tCommon = useTranslations("common");
  const tProfile = useTranslations("practitioner.profile");
  const languageLabel = useLanguageLabel();
  const tTrack = useTranslations("packageTrack");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  // Client notes 2026-10-25 — the packages the request names, read the same
  // way as the picker on step 2 (which refreshes this after saving).
  const { data: trackOptions } = useQuery({
    queryKey: PACKAGE_TRACK_OPTIONS_KEY,
    queryFn: fetchPackageTrackOptions,
    enabled: packageModelEnabled,
  });
  const requestedPackageNames = (trackOptions?.packages ?? [])
    .filter((p) => trackOptions?.requestedIds.includes(p.id))
    .map((p) => p.name);

  // The same checks submitForApproval makes, listed up front with a way to each
  // step — a single "complete your profile" error left the therapist guessing.
  const missing: MissingItem[] = [
    ...(!photoUrl
      ? [{ key: "photo", label: tReview("missingPhoto"), step: ONBOARDING_STEP.about }]
      : []),
    ...(!bio?.bio?.trim()
      ? [{ key: "bio", label: tReview("missingBio"), step: ONBOARDING_STEP.about }]
      : []),
    ...(treatmentTypes.length === 0
      ? [{ key: "treatments", label: tReview("missingTreatments"), step: ONBOARDING_STEP.treatments }]
      : []),
    ...treatmentTypes
      .filter((b) => !b.hasCertificate || b.invoiceCount < REQUIRED_INVOICES)
      .map((b) => ({
        key: `block-${b.id}`,
        label: tReview("missingBlockFiles", { name: b.typeName || tReview("unnamedType") }),
        step: ONBOARDING_STEP.treatments,
      })),
    ...(languages.length === 0
      ? [{ key: "languages", label: tReview("missingLanguages"), step: ONBOARDING_STEP.languages }]
      : []),
    ...(!(bankDetails?.bankName && bankDetails.bankAccountNumber && bankDetails.bankBranchNumber && bankDetails.bankNumber && bankDetails.vatStatus && bankDetails.businessNumber)
      ? [{ key: "bank", label: tReview("missingBank"), step: ONBOARDING_STEP.bank }]
      : []),
    ...(!agreementSigned
      ? [{ key: "agreement", label: tReview("missingAgreement"), step: ONBOARDING_STEP.agreement }]
      : []),
  ];

  const handleSubmit = async () => {
    setIsLoading(true);
    setError("");
    const result = await submitForApproval();
    if (result.success) {
      onSubmit();
    } else {
      setError(result.error ?? tCommon("error"));
    }
    setIsLoading(false);
  };

  // The wizard is five steps — About, Treatment types, Languages, Agreement,
  // Review — so each card edits the step it actually belongs to. It used to
  // list the retired ten-step order and send "edit" to steps that no longer
  // render anything, and to read profile fields that step 2 stopped writing,
  // which is why everything showed as empty (QA, 2026-09-28).
  return (
    <div className="flex flex-col">
      <h1 className="text-[36px] font-semibold leading-tight text-foreground">
        {t("step8Title")}
      </h1>
      <p className="mt-2 text-[18px] font-light text-[#666]">
        {t("reviewSubtitle")}
      </p>

      <div className="mt-8 flex flex-col gap-4">
        <ReviewCard
          title={t("step6Title")}
          onEdit={() => onEditStep(ONBOARDING_STEP.about)}
          editLabel={tCommon("edit")}
        >
          <div className="flex items-start gap-4">
            {/* First in DOM = visual right in RTL. */}
            <div className="flex size-[64px] shrink-0 items-center justify-center overflow-hidden rounded-full border border-border-input bg-muted">
              {photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photoUrl} alt={tReview("photoAlt")} className="size-full object-cover" />
              ) : (
                <span className="px-1 text-center text-[11px] text-destructive">
                  {tReview("noPhoto")}
                </span>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              <p className="whitespace-pre-line text-[14px] text-[#666]">
                {bio?.bio
                  ? bio.bio.length > 240
                    ? `${bio.bio.substring(0, 240)}…`
                    : bio.bio
                  : t("notWritten")}
              </p>
              {bio?.certificationDescription && (
                <p className="text-[13px] text-[#666]">
                  <span className="font-medium text-foreground">
                    {tReview("certificationDescription")}
                  </span>{" "}
                  {bio.certificationDescription}
                </p>
              )}
            </div>
          </div>
        </ReviewCard>

        <ReviewCard
          title={t("reviewTreatmentsTitle")}
          onEdit={() => onEditStep(ONBOARDING_STEP.treatments)}
          editLabel={tCommon("edit")}
        >
          {treatmentTypes.length === 0 ? (
            <p className="text-[14px] text-[#666]">{t("reviewNoTreatments")}</p>
          ) : (
            <ul className="flex flex-col gap-4">
              {treatmentTypes.map((block) => {
                const filesComplete =
                  block.hasCertificate && block.invoiceCount >= REQUIRED_INVOICES;
                return (
                  <li key={block.id} className="flex flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-2 text-[14px] font-medium text-foreground">
                      {block.typeName || tReview("unnamedType")}
                      {block.isCustomType && (
                        <span className="rounded-full bg-[#FFF4D6] px-2 py-0.5 text-[11px] font-normal text-[#9A6700]">
                          {tReview("customTypePending")}
                        </span>
                      )}
                    </span>
                    <span className="text-[13px] text-[#666]">
                      ₪{block.price}
                      {" · "}
                      {tOptions("sessionLengthValue", { minutes: block.durationMinutes })}
                    </span>
                    <span className="text-[13px] text-[#666]">
                      {block.specialtyNames.length > 0
                        ? block.specialtyNames.join(", ")
                        : t("notSelected")}
                    </span>
                    <span
                      className={cn(
                        "text-[13px]",
                        filesComplete ? "text-[#666]" : "text-destructive"
                      )}
                    >
                      {block.hasCertificate
                        ? t("reviewCertificateOk")
                        : t("reviewCertificateMissing")}
                      {" · "}
                      {tReview("invoicesProgress", {
                        count: block.invoiceCount,
                        total: REQUIRED_INVOICES,
                      })}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3 border-t border-border-input pt-3 text-[13px] text-[#666]">
            {packageModelEnabled ? tReview("packageModelOn") : tReview("packageModelOff")}
          </p>
          {packageModelEnabled && requestedPackageNames.length > 0 && (
            <p className="mt-1 break-words text-[13px] text-[#666]">
              {tTrack("reviewPackages", { packages: requestedPackageNames.join(", ") })}
            </p>
          )}
        </ReviewCard>

        <ReviewCard
          title={t("step5Title")}
          onEdit={() => onEditStep(ONBOARDING_STEP.languages)}
          editLabel={tCommon("edit")}
        >
          <p className="text-[14px] text-[#666]">
            {languages.map(languageLabel).join(", ") || t("notSelected")}
          </p>
        </ReviewCard>

        <ReviewCard
          title={tProfile("bankAccountDetails")}
          onEdit={() => onEditStep(ONBOARDING_STEP.bank)}
          editLabel={tCommon("edit")}
        >
          <p className="text-[14px] text-[#666]">
            {bankDetails?.bankName && bankDetails.bankAccountNumber
              ? `${bankDetails.bankName} · ••••${bankDetails.bankAccountNumber.slice(-4)}`
              : tReview("missingBank")}
          </p>
          {bankDetails?.vatStatus && <p className="mt-1 text-[13px] text-[#666]">{tProfile("vatStatus")}: {tProfile(bankDetails.vatStatus === "exempt" ? "vatExempt" : bankDetails.vatStatus === "company" ? "vatCompany" : "vatRegistered")}</p>}
        </ReviewCard>

        <ReviewCard
          title={t("reviewAgreementTitle")}
          onEdit={() => onEditStep(ONBOARDING_STEP.agreement)}
          editLabel={tCommon("edit")}
        >
          <p className="text-[14px] text-[#666]">
            {agreementSigned ? t("reviewAgreementSigned") : t("reviewAgreementPending")}
          </p>
        </ReviewCard>
      </div>

      {underReview ? (
        <p className="mt-6 rounded-[10px] bg-[#e0ffed] px-4 py-3 text-[14px] text-[#0d8a27]">
          {tReview("alreadySubmitted")}
        </p>
      ) : (
        missing.length > 0 && (
          <div
            role="alert"
            className="mt-6 flex flex-col gap-2 rounded-[10px] border border-[#f2dda0] bg-[#FFF4D6] px-4 py-3 text-[14px] text-[#9A6700]"
          >
            <span className="flex items-center gap-2 font-medium">
              <AlertTriangle className="size-4 shrink-0" aria-hidden />
              {tReview("missingTitle")}
            </span>
            <ul className="flex flex-col gap-1">
              {missing.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    onClick={() => onEditStep(item.step)}
                    className="text-start underline hover:no-underline"
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )
      )}

      {error && <p className="mt-4 text-[14px] text-destructive">{error}</p>}

      <div className="mt-8 flex gap-3">
        {underReview ? (
          <Button className="flex-1" onClick={onSubmit}>
            {tReview("done")}
          </Button>
        ) : (
          <Button
            className="flex-1"
            disabled={isLoading || missing.length > 0}
            onClick={handleSubmit}
          >
            {isLoading ? (
              <Spinner size="sm" className="border-white/30 border-t-white" />
            ) : (
              t("submitForApproval")
            )}
          </Button>
        )}
        <Button variant="secondary" className="bg-[#F4F7F7]" onClick={onBack}>
          {t("back")}
        </Button>
      </div>
    </div>
  );
}

function ReviewCard({
  title,
  editLabel,
  onEdit,
  children,
}: {
  title: string;
  editLabel: string;
  onEdit: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-[10px] border border-border-input bg-white p-5">
      <div className="flex items-center justify-between">
        <h3 className="text-[16px] font-medium text-foreground">{title}</h3>
        <button
          type="button"
          onClick={onEdit}
          aria-label={`${editLabel} — ${title}`}
          className="flex items-center gap-1 text-[14px] text-primary hover:underline"
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden />
          {editLabel}
        </button>
      </div>
      <div className="mt-2">{children}</div>
    </div>
  );
}
