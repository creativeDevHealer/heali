"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  TreatmentTypesEditor,
  useTreatmentTypeData,
  toPayload,
} from "@/components/practitioner/treatment-types-editor";
import {
  saveTreatmentTypes,
  savePackageModel,
  fetchPackageSessionPayout,
} from "../actions";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import {
  PackageTrackPicker,
  PACKAGE_TRACK_OPTIONS_KEY,
} from "@/components/practitioner/package-track-picker";

interface StepTreatmentPricingProps {
  /**
   * What the therapist chose last time. The switch used to start unticked on
   * every visit, so coming back to this step and pressing Continue quietly
   * took a therapist out of the package model.
   */
  initialPackageEnabled: boolean;
  onPackageEnabledSaved: (enabled: boolean) => void;
  onNext: () => void;
  onBack: () => void;
}

/**
 * Treatment Pricing — therapist notes #12–#23.
 *
 * Replaces the old single price + pricing-model radio. Each treatment type is
 * its own block with its own specializations, price, certificate and five
 * invoices, because admin approves them independently (#23).
 *
 * The block editor itself is shared with the business profile (#39), so a
 * therapist edits the same fields in both places.
 */
export function StepTreatmentPricing({
  initialPackageEnabled,
  onPackageEnabledSaved,
  onNext,
  onBack,
}: StepTreatmentPricingProps) {
  const t = useTranslations("onboarding.practitioner");
  const { blocks, setBlocks, domains, specialties, isLoading } = useTreatmentTypeData();
  const [packageEnabled, setPackageEnabled] = useState(initialPackageEnabled);
  // Client notes 2026-10-25 — which packages the request is for; undefined
  // when there is nothing to choose (see PackageTrackPicker).
  const [packageIds, setPackageIds] = useState<string[] | undefined>(undefined);
  const queryClient = useQueryClient();
  const [packagePayout, setPackagePayout] = useState(150);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void fetchPackageSessionPayout().then(setPackagePayout);
  }, []);

  const handleSave = async () => {
    setIsSaving(true);
    setError("");
    const packageResult = await savePackageModel(packageEnabled, packageIds);
    if (packageResult.success) {
      onPackageEnabledSaved(packageEnabled);
      // The review step lists the requested packages from this query.
      void queryClient.invalidateQueries({ queryKey: PACKAGE_TRACK_OPTIONS_KEY });
    } else if (packageIds !== undefined) {
      // Client notes 2026-10-25 — a request has to name a package; say so
      // rather than move on with the request unsaved.
      setIsSaving(false);
      setError(packageResult.error ?? t("saveFailed"));
      return;
    }
    const result = await saveTreatmentTypes(toPayload(blocks));
    setIsSaving(false);
    if (result.success) onNext();
    else setError(result.error ?? t("saveFailed"));
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* #14 — heading + subtext */}
      <div className="flex flex-col gap-1">
        <h1 className="text-[28px] md:text-[34px] font-semibold text-foreground">
          {t("treatmentPricingTitle")}
        </h1>
        <p className="text-[16px] font-light text-[#666]">
          {t("treatmentPricingSubtitle")}
        </p>
      </div>

      {/* #15 — one switch for the therapist, not per treatment type */}
      <div className="rounded-[12px] border border-border-input bg-white p-4">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={packageEnabled}
            onChange={(e) => setPackageEnabled(e.target.checked)}
            className="mt-1 size-4 shrink-0 accent-primary"
          />
          <span className="flex flex-col gap-1">
            <span className="text-[16px] font-medium text-foreground">
              {t("joinPackagesModel")}
            </span>
            <span className="text-[14px] font-light text-[#666]">
              {t("joinBothModels")} — {t("packagesModelPayout")} {packagePayout} ₪ {t("perTreatmentSuffix")}
              {t("percentageModelPayout")}
            </span>
          </span>
        </label>
        {packageEnabled && (
          <PackageTrackPicker blocks={blocks} selected={packageIds} onChange={setPackageIds} />
        )}
      </div>

      <TreatmentTypesEditor
        blocks={blocks}
        setBlocks={setBlocks}
        domains={domains}
        specialties={specialties}
      />

      {error && <p className="text-[14px] text-destructive">{error}</p>}

      {/* #22 — Continue primary, Back secondary */}
      <div className="flex gap-3">
        <Button className="flex-1" disabled={isSaving} onClick={handleSave}>
          {isSaving ? <Spinner size="sm" className="border-white/30 border-t-white" /> : t("continue")}
        </Button>
        <Button variant="secondary" className="bg-[#F4F7F7]" onClick={onBack} disabled={isSaving}>
          {t("back")}
        </Button>
      </div>
    </div>
  );
}
