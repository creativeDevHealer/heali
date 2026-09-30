"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Pencil } from "lucide-react";
import { submitForApproval } from "../actions";
import type { BioValues } from "@/lib/validations/practitioner-onboarding";

/**
 * One treatment block as the review screen shows it, with the ids already
 * resolved to names by the wizard.
 */
export interface ReviewTreatmentType {
  id: string;
  typeName: string;
  specialtyNames: string[];
  price: number;
  hasCertificate: boolean;
  invoiceCount: number;
}

interface StepReviewProps {
  treatmentTypes: ReviewTreatmentType[];
  languages: string[];
  bio: BioValues | null;
  agreementSigned: boolean;
  onSubmit: () => void;
  onBack: () => void;
  onEditStep: (step: number) => void;
}

export function StepReview({
  treatmentTypes,
  languages,
  bio,
  agreementSigned,
  onSubmit,
  onBack,
  onEditStep,
}: StepReviewProps) {
  const t = useTranslations("onboarding.practitioner");
  const tCommon = useTranslations("common");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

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
        <ReviewCard title={t("step6Title")} onEdit={() => onEditStep(1)} editLabel={tCommon("edit")}>
          <p className="text-[14px] text-[#666]">
            {bio?.bio
              ? bio.bio.length > 100
                ? `${bio.bio.substring(0, 100)}...`
                : bio.bio
              : t("notWritten")}
          </p>
        </ReviewCard>

        <ReviewCard
          title={t("reviewTreatmentsTitle")}
          onEdit={() => onEditStep(2)}
          editLabel={tCommon("edit")}
        >
          {treatmentTypes.length === 0 ? (
            <p className="text-[14px] text-[#666]">{t("reviewNoTreatments")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {treatmentTypes.map((block) => (
                <li key={block.id} className="flex flex-col gap-0.5">
                  <span className="text-[14px] font-medium text-foreground">
                    {block.typeName} — ₪{block.price}
                  </span>
                  <span className="text-[13px] text-[#666]">
                    {block.specialtyNames.length > 0
                      ? block.specialtyNames.join(", ")
                      : t("notSelected")}
                  </span>
                  <span className="text-[13px] text-[#666]">
                    {block.hasCertificate
                      ? t("reviewCertificateOk")
                      : t("reviewCertificateMissing")}
                    {" · "}
                    {t("invoicesUploaded", { count: block.invoiceCount })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </ReviewCard>

        <ReviewCard title={t("step5Title")} onEdit={() => onEditStep(3)} editLabel={tCommon("edit")}>
          <p className="text-[14px] text-[#666]">
            {languages.join(", ") || t("notSelected")}
          </p>
        </ReviewCard>

        <ReviewCard
          title={t("reviewAgreementTitle")}
          onEdit={() => onEditStep(4)}
          editLabel={tCommon("edit")}
        >
          <p className="text-[14px] text-[#666]">
            {agreementSigned ? t("reviewAgreementSigned") : t("reviewAgreementPending")}
          </p>
        </ReviewCard>
      </div>

      {error && <p className="mt-4 text-[14px] text-destructive">{error}</p>}

      <div className="mt-8 flex gap-3">
        <Button className="flex-1" disabled={isLoading} onClick={handleSubmit}>
          {isLoading ? (
            <Spinner size="sm" className="border-white/30 border-t-white" />
          ) : (
            t("submitForApproval")
          )}
        </Button>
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
          className="flex items-center gap-1 text-[14px] text-primary hover:underline"
        >
          <Pencil className="h-3.5 w-3.5" />
          {editLabel}
        </button>
      </div>
      <div className="mt-2">{children}</div>
    </div>
  );
}
