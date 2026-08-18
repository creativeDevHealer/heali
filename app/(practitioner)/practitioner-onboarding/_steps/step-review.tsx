"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Pencil } from "lucide-react";
import { submitForApproval } from "../actions";
import type { BioValues } from "@/lib/validations/practitioner-onboarding";

interface StepReviewProps {
  domainNames: string[];
  specialtyNames: string[];
  pricing: { pricingModel: string; price: string } | null;
  languages: string[];
  bio: BioValues | null;
  certificateCount: number;
  invoiceCount: number;
  referenceCount: number;
  onSubmit: () => void;
  onBack: () => void;
  onEditStep: (step: number) => void;
}

// DB pricing_model value → i18n key inside the onboarding.practitioner namespace.
const PRICING_LABEL_KEYS: Record<string, string> = {
  per_treatment: "pricePerTreatment",
  per_hour: "pricePerHour",
  per_package: "pricePerPackage",
};

export function StepReview({
  domainNames,
  specialtyNames,
  pricing,
  languages,
  bio,
  certificateCount,
  invoiceCount,
  referenceCount,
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

  const pricingModelLabel = (model: string) => {
    const key = PRICING_LABEL_KEYS[model];
    return key ? t(key) : model;
  };

  const sections = [
    {
      title: t("step1Title"),
      step: 1,
      content: domainNames.join(", ") || t("notSelected"),
    },
    {
      title: t("step2Title"),
      step: 2,
      content: specialtyNames.join(", ") || t("notSelected"),
    },
    {
      title: t("step3Title"),
      step: 3,
      content: pricing
        ? `${pricingModelLabel(pricing.pricingModel)} — ₪${pricing.price}`
        : t("notSet"),
    },
    {
      title: t("step4Title"),
      step: 4,
      content: t("certificatesUploaded", { count: certificateCount }),
    },
    {
      title: t("invoicesSectionTitle"),
      step: 5,
      content: t("invoicesUploaded", { count: invoiceCount }),
    },
    {
      title: t("referencesSectionTitle"),
      step: 6,
      content: t("referencesUploaded", { count: referenceCount }),
    },
    {
      // i18n key step5Title still describes "Languages" — kept since the
      // content didn't change, only the step number shifted.
      title: t("step5Title"),
      step: 7,
      content: languages.join(", ") || t("notSelected"),
    },
    {
      title: t("step6Title"),
      step: 8,
      content: bio?.bio
        ? bio.bio.length > 100
          ? bio.bio.substring(0, 100) + "..."
          : bio.bio
        : t("notWritten"),
    },
  ];

  return (
    <div className="flex flex-col">
      <h1 className="text-[36px] font-semibold leading-tight text-foreground">
        {t("step8Title")}
      </h1>
      <p className="mt-2 text-[18px] font-light text-[#666]">
        {t("reviewSubtitle")}
      </p>

      <div className="mt-8 flex flex-col gap-4">
        {sections.map((section) => (
          <div
            key={section.step}
            className="rounded-[10px] border border-border-input bg-white p-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-medium text-foreground">
                {section.title}
              </h3>
              <button
                type="button"
                onClick={() => onEditStep(section.step)}
                className="flex items-center gap-1 text-[14px] text-primary hover:underline"
              >
                <Pencil className="h-3.5 w-3.5" />
                {tCommon("edit")}
              </button>
            </div>
            <p className="mt-2 text-[14px] text-[#666]">{section.content}</p>
          </div>
        ))}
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
