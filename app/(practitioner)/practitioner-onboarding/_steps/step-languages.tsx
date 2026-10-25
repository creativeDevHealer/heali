"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { X } from "lucide-react";
import { saveLanguages } from "../actions";

// The stored `value` stays Hebrew — it is written to practitioner_profiles.languages
// and matched against the discovery language filter, so it must never change — while
// `key` picks the label to display under sharedUi.languages. Exported for the
// profile page, where the list is edited directly (client notes 2026-10-25).
export const AVAILABLE_LANGUAGES = [
  { value: "עברית", key: "hebrew" },
  { value: "אנגלית", key: "english" },
  { value: "ערבית", key: "arabic" },
  { value: "רוסית", key: "russian" },
  { value: "צרפתית", key: "french" },
  { value: "אמהרית", key: "amharic" },
  { value: "ספרדית", key: "spanish" },
  { value: "גרמנית", key: "german" },
  { value: "יידיש", key: "yiddish" },
] as const;

const LANGUAGE_KEYS: Record<string, string> = Object.fromEntries(
  AVAILABLE_LANGUAGES.map((item) => [item.value, item.key])
);

/**
 * A stored language value, labelled in the reader's language. A profile may
 * hold a language an admin typed in that isn't on the list above; that falls
 * back to the stored Hebrew so it still renders. Shared with the review step.
 */
export function useLanguageLabel() {
  const tLang = useTranslations("sharedUi.languages");
  return (lang: string) => {
    const key = LANGUAGE_KEYS[lang];
    return key ? tLang(key) : lang;
  };
}

interface StepLanguagesProps {
  initialSelected: string[];
  onNext: (languages: string[]) => void;
  onBack: (languages: string[]) => void;
}

export function StepLanguages({ initialSelected, onNext, onBack }: StepLanguagesProps) {
  const t = useTranslations("onboarding.practitioner");
  const tCommon = useTranslations("common");
  const tLang = useTranslations("sharedUi.languages");
  const labelFor = useLanguageLabel();
  // Hebrew is pre-selected on a Hebrew-first platform; a therapist who works in
  // another language deselects it. Still guarded — at least one is required.
  const [selected, setSelected] = useState<string[]>(
    initialSelected.length > 0 ? initialSelected : ["עברית"]
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

  const toggle = (lang: string) => {
    setSelected((prev) =>
      prev.includes(lang) ? prev.filter((l) => l !== lang) : [...prev, lang]
    );
  };

  const handleBack = async () => {
    if (selected.length > 0) {
      await saveLanguages(selected).catch(() => {});
    }
    onBack(selected);
  };

  const handleNext = async () => {
    if (selected.length === 0) {
      setError(t("languagesRequired"));
      return;
    }
    setIsLoading(true);
    setError("");
    const result = await saveLanguages(selected);
    if (result.success) {
      onNext(selected);
    } else {
      setError(result.error ?? tCommon("error"));
    }
    setIsLoading(false);
  };

  return (
    <div className="flex flex-col">
      <h1 className="text-[36px] font-semibold leading-tight text-foreground">
        {t("languagesTitle")}
      </h1>

      {/* Selected chips */}
      {selected.length > 0 && (
        <div className="mt-6 flex flex-wrap gap-2">
          {selected.map((lang) => (
            <span
              key={lang}
              className="flex items-center gap-1.5 rounded-[5px] bg-gradient-to-b from-[#EBECEC] to-white px-3 py-1.5 text-[14px]"
            >
              {labelFor(lang)}
              <button
                type="button"
                onClick={() => toggle(lang)}
                aria-label={t("removeLanguage")}
                className="text-[#666] hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Available languages */}
      <div className="mt-6 flex flex-wrap gap-3">
        {AVAILABLE_LANGUAGES.filter((item) => !selected.includes(item.value)).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => toggle(item.value)}
            className="rounded-full border border-border-input bg-white px-5 py-2.5 text-[14px] text-foreground transition-colors hover:border-primary/40"
          >
            + {tLang(item.key)}
          </button>
        ))}
      </div>

      {error && <p className="mt-4 text-[14px] text-destructive">{error}</p>}

      <div className="mt-8 flex gap-3">
        <Button className="flex-1" disabled={isLoading} onClick={handleNext}>
          {isLoading ? (
            <Spinner size="sm" className="border-white/30 border-t-white" />
          ) : (
            t("continue")
          )}
        </Button>
        <Button variant="secondary" className="bg-[#F4F7F7]" onClick={handleBack}>
          {t("back")}
        </Button>
      </div>
    </div>
  );
}
