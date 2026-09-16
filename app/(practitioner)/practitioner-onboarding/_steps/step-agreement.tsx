"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { LegalDocumentView } from "@/components/shared/legal-document";
import { LEGAL_DOCUMENTS } from "@/lib/legal/documents";
import { saveAgreement } from "../actions";

interface StepAgreementProps {
  onNext: () => void;
  onBack: () => void;
}

/**
 * The therapist joining agreement — the client's own text since 2026-09-16
 * (docs/legal/therapist-agreement.txt). Ticking the box is the signature, so
 * the full document is on screen, scrollable, rather than a summary.
 */
export function StepAgreement({ onNext, onBack }: StepAgreementProps) {
  const t = useTranslations("onboarding.practitioner");
  const tCommon = useTranslations("common");
  const [agreed, setAgreed] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

  const handleNext = async () => {
    if (!agreed) {
      setError(t("agreementRequired"));
      return;
    }
    setIsLoading(true);
    setError("");
    const result = await saveAgreement();
    if (result.success) {
      onNext();
    } else {
      setError(result.error ?? tCommon("error"));
    }
    setIsLoading(false);
  };

  return (
    <div className="flex flex-col">
      <h1 className="text-[36px] font-semibold leading-tight text-foreground">
        {t("agreement")}
      </h1>
      <p className="mt-2 text-[18px] font-light text-[#666]">{t("agreementSubtitle")}</p>

      <div className="mt-6 max-h-[460px] overflow-y-auto rounded-[10px] border border-border-input bg-white p-6">
        <LegalDocumentView doc={LEGAL_DOCUMENTS.therapistAgreement} compact />
      </div>

      {/* Checkbox */}
      <label className="mt-6 flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          className="mt-1 h-5 w-5 rounded border-border-input accent-primary"
        />
        <span className="text-[15px] text-foreground">{t("agreementConsent")}</span>
      </label>

      {error && <p className="mt-4 text-[14px] text-destructive">{error}</p>}

      <div className="mt-8 flex gap-3">
        <Button className="flex-1" disabled={!agreed || isLoading} onClick={handleNext}>
          {isLoading ? (
            <Spinner size="sm" className="border-white/30 border-t-white" />
          ) : (
            t("continue")
          )}
        </Button>
        <Button variant="secondary" className="bg-[#F4F7F7]" onClick={onBack}>
          {t("back")}
        </Button>
      </div>
    </div>
  );
}
