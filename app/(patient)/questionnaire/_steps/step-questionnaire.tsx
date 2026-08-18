"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { saveQuestionnaireResponses, completeOnboarding } from "../actions";

interface StepQuestionnaireProps {
  onComplete: () => void;
  onBack: () => void;
}

// Placeholder questions — will be replaced with dynamic content from DB/config.
// `value` is what lands in patient_profiles.questionnaire_responses, so it stays
// fixed; only `labelKey` (resolved under onboarding.patient.questions) is shown.
const PLACEHOLDER_QUESTIONS = [
  {
    id: "q1",
    options: [
      { value: "טיפול גופני", labelKey: "physical" },
      { value: "טיפול רגשי", labelKey: "emotional" },
      { value: "טיפול משולב", labelKey: "combined" },
      { value: "עוד לא בטוח/ה", labelKey: "unsure" },
    ],
  },
  {
    id: "q2",
    options: [
      { value: "כן, יש לי ניסיון", labelKey: "experienced" },
      { value: "ניסיתי פעם אחת", labelKey: "onceBefore" },
      { value: "לא, זו הפעם הראשונה", labelKey: "firstTime" },
    ],
  },
  {
    id: "q3",
    options: [
      { value: "ניסיון מקצועי", labelKey: "professionalExperience" },
      { value: "קרבה גיאוגרפית", labelKey: "proximity" },
      { value: "מחיר נוח", labelKey: "affordablePrice" },
      { value: "חיבור אישי", labelKey: "personalConnection" },
    ],
  },
];

export function StepQuestionnaire({
  onComplete,
  onBack,
}: StepQuestionnaireProps) {
  const t = useTranslations("onboarding.patient");
  const tCommon = useTranslations("common");
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSelect = (questionId: string, option: string) => {
    setResponses((prev) => ({ ...prev, [questionId]: option }));
  };

  const allAnswered = PLACEHOLDER_QUESTIONS.every((q) => responses[q.id]);

  const handleSubmit = async () => {
    setIsLoading(true);
    setError("");

    const saveResult = await saveQuestionnaireResponses(responses);
    if (!saveResult.success) {
      setError(t("saveResponsesError"));
      setIsLoading(false);
      return;
    }

    const completeResult = await completeOnboarding();
    if (!completeResult.success) {
      setError(t("completeOnboardingError"));
      setIsLoading(false);
      return;
    }

    onComplete();
  };

  return (
    <div className="flex flex-col">
      <h1 className="text-[40px] font-semibold leading-tight text-foreground">
        {t("step6Title")}
      </h1>
      <p className="mt-2 text-[18px] font-light text-[#666]">
        {t("step6Subtitle")}
      </p>

      <div className="mt-8 flex flex-col gap-8">
        {PLACEHOLDER_QUESTIONS.map((q) => (
          <div key={q.id}>
            <h3 className="text-[17px] font-medium text-foreground">
              {t(`questions.${q.id}.question`)}
            </h3>
            <div className="mt-3 flex flex-col gap-2">
              {q.options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => handleSelect(q.id, option.value)}
                  className={`rounded-[10px] border px-4 py-3 text-start text-[15px] transition-colors ${
                    responses[q.id] === option.value
                      ? "border-primary bg-primary/5 font-medium text-primary"
                      : "border-border-input bg-white text-foreground hover:border-primary/40"
                  }`}
                >
                  {t(`questions.${q.id}.${option.labelKey}`)}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      {error && (
        <p className="mt-4 text-[14px] text-destructive">{error}</p>
      )}

      <div className="mt-8 flex gap-3">
        <Button
          className="flex-1"
          disabled={!allAnswered || isLoading}
          onClick={handleSubmit}
        >
          {isLoading ? (
            <Spinner size="sm" className="border-white/30 border-t-white" />
          ) : (
            t("completeOnboarding")
          )}
        </Button>
        <Button
          variant="secondary"
          className="bg-[#F4F7F7]"
          onClick={onBack}
        >
          {tCommon("back")}
        </Button>
      </div>
    </div>
  );
}
