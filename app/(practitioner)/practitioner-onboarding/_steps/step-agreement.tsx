"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { saveAgreement } from "../actions";

interface StepAgreementProps {
  onNext: () => void;
  onBack: () => void;
}

// Hardcoded for now — flip once the client supplies the real legal text and
// the server-side AGREEMENT_TEXT_FINAL env is set to "true". Keeping the
// banner client-side too means the visible warning + the server-side
// signed_at write get removed together (one PR touches both).
const AGREEMENT_IS_DRAFT = true;

export function StepAgreement({ onNext, onBack }: StepAgreementProps) {
  const t = useTranslations("onboarding.practitioner");
  const tCommon = useTranslations("common");
  const [agreed, setAgreed] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

  const handleNext = async () => {
    if (!agreed) {
      setError(
        AGREEMENT_IS_DRAFT
          ? t("agreementDraftRequired")
          : t("agreementRequired")
      );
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
      <p className="mt-2 text-[18px] font-light text-[#666]">
        {AGREEMENT_IS_DRAFT
          ? t("agreementDraftSubtitle")
          : t("agreementSubtitle")}
      </p>

      {/* Non-binding draft banner — only when AGREEMENT_IS_DRAFT.
          Surfaces clearly that this text isn't legally binding. */}
      {AGREEMENT_IS_DRAFT && (
        <div className="mt-6 flex items-start gap-3 rounded-[10px] border border-[#F5C518] bg-[#FFF8DC] p-4">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-[#9A6700]" />
          <div className="text-[14px] leading-snug text-[#5C4A00]">
            <p className="font-semibold mb-1">{t("agreementDraftBannerTitle")}</p>
            <p>{t("agreementDraftBannerBody")}</p>
          </div>
        </div>
      )}

      {/* Agreement text */}
      <div className="mt-6 max-h-[400px] overflow-y-auto rounded-[10px] border border-border-input bg-white p-6">
        <h3 className="text-[18px] font-medium text-foreground">
          {AGREEMENT_IS_DRAFT
            ? t("agreementDraftHeading")
            : t("agreementHeading")}
        </h3>
        <div className="mt-4 space-y-4 text-[15px] leading-relaxed text-[#666]">
          <p>
            {AGREEMENT_IS_DRAFT
              ? t("agreementDraftIntro")
              : t("agreementIntro")}
          </p>
          {(
            [
              "agreementClause1",
              "agreementClause2",
              "agreementClause3",
              "agreementClause4",
              "agreementClause5",
            ] as const
          ).map((key) => (
            <p key={key}>
              {t.rich(key, {
                b: (chunks) => <strong className="text-foreground">{chunks}</strong>,
              })}
            </p>
          ))}
        </div>
      </div>

      {/* Checkbox */}
      <label className="mt-6 flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          className="mt-1 h-5 w-5 rounded border-border-input accent-primary"
        />
        <span className="text-[15px] text-foreground">
          {AGREEMENT_IS_DRAFT
            ? t("agreementDraftConsent")
            : t("agreementConsent")}
        </span>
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
