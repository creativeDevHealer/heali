"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  FIRST_QUESTION,
  TRACKS,
  keywordsFromAnswers,
  questionsForTrack,
  type Question,
  type TrackKey,
} from "@/lib/questionnaire/tree";
import { useQueryClient } from "@tanstack/react-query";
import { saveQuestionnaireResponses } from "./actions";
import { keywordsFromFreeText, rememberMatches } from "./match-actions";
import { trackEvent } from "@/lib/analytics/events";
import { PATIENT_MATCHES_KEY, stashPendingMatches } from "@/lib/queries/matches";

type Stage = "entry" | "questions";

/**
 * The Heali Assistant — patient notes P6, P7 and P8.
 *
 * P7 puts the free-text field before any structured question: filling it skips
 * the closed questions entirely. The "I'd rather answer questions" link is the
 * other door, and both end at the same results screen.
 */
export function AssistantFlow({ initialMode }: { initialMode?: "ai" | "questions" }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const t = useTranslations("patient.questionnaire");
  const tCommon = useTranslations("common");
  // The decision tree in lib/questionnaire/tree.ts keys its questions and
  // options by id/value; the visible wording lives here, under
  // patient.questionnaire.tree.<questionId>.{question,<optionValue>}.
  const tTree = useTranslations("patient.questionnaire.tree");

  const [stage, setStage] = useState<Stage>(initialMode === "questions" ? "questions" : "entry");
  const [freeText, setFreeText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [stepIndex, setStepIndex] = useState(0);

  // The track is decided by the FIRST selection on Q1 (P8); until Q1 is
  // answered there is only Q1 to show.
  const track = (answers[FIRST_QUESTION.id]?.[0] ?? null) as TrackKey | null;
  const questions: Question[] = useMemo(
    () => (track && TRACKS[track] ? questionsForTrack(track) : [FIRST_QUESTION]),
    [track]
  );

  const current = questions[Math.min(stepIndex, questions.length - 1)];
  const isLast = stepIndex >= questions.length - 1;
  const selected = answers[current.id] ?? [];
  // P8 — the bar reflects the chosen track's length, so it doesn't jump.
  const progress = Math.round(((stepIndex + 1) / questions.length) * 100);

  const finish = async (keywords: string[], responses: Record<string, string[]>) => {
    setIsSubmitting(true);
    // Saved as a flat record so the existing patient_profiles column shape is
    // unchanged; multi-select answers join with a comma.
    const flat: Record<string, string> = {};
    for (const [key, value] of Object.entries(responses)) flat[key] = value.join(",");
    if (freeText.trim()) flat.free_text = freeText.trim();
    // Saving is a convenience for a signed-in patient's profile; the results
    // don't depend on it, so a failed save must not strand them here.
    try {
      await saveQuestionnaireResponses(flat);
    } catch (err) {
      console.error("[assistant] saving responses failed:", err);
    }
    // PRD §9.1 — the match is kept for the patient's "Matched" tab and home
    // page. A guest has no account yet, so the keywords wait in this tab
    // until they sign up. Same rule as above: never blocks the results.
    try {
      const remembered = await rememberMatches(keywords);
      if (!remembered.signedIn) stashPendingMatches(keywords);
      else if (remembered.saved) queryClient.setQueryData(PATIENT_MATCHES_KEY, remembered.matches);
    } catch (err) {
      console.error("[assistant] saving the match failed:", err);
    }

    trackEvent("assistant_complete", {
      mode: freeText.trim() ? "free_text" : "questions",
      matched_keywords: keywords.length,
    });
    const params = new URLSearchParams();
    if (keywords.length > 0) params.set("k", keywords.join("|"));
    router.push(`/questionnaire/results${params.size > 0 ? `?${params}` : ""}`);
  };

  const handleFreeTextSubmit = async () => {
    if (!freeText.trim()) return;
    setIsSubmitting(true);
    let keywords: string[];
    try {
      keywords = await keywordsFromFreeText(freeText);
    } catch (err) {
      console.error("[assistant] reading free text failed:", err);
      setIsSubmitting(false);
      toast.error(tCommon("error"));
      return;
    }
    if (keywords.length === 0) {
      // Nothing recognisable — say so rather than showing an arbitrary list.
      setIsSubmitting(false);
      toast.error(t("noMatchFound"));
      return;
    }
    await finish(keywords, {});
  };

  const toggleOption = (value: string) => {
    setAnswers((prev) => {
      const existing = prev[current.id] ?? [];
      if (!current.multiSelect) return { ...prev, [current.id]: [value] };
      return {
        ...prev,
        [current.id]: existing.includes(value)
          ? existing.filter((v) => v !== value)
          : [...existing, value],
      };
    });
  };

  const handleNext = async () => {
    if (selected.length === 0) return;
    if (!isLast) {
      setStepIndex((i) => i + 1);
      return;
    }
    await finish(keywordsFromAnswers(answers), answers);
  };

  // P8 — back works on every step, and from the first question it returns to
  // the free-text field rather than dead-ending.
  const handleBack = () => {
    if (stepIndex > 0) {
      setStepIndex((i) => i - 1);
      return;
    }
    if (initialMode === "questions") {
      // "/" rather than /home: a guest can be here now, and middleware sends a
      // signed-in patient on from "/" to /home anyway.
      router.push("/");
      return;
    }
    setStage("entry");
  };

  if (stage === "entry") {
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex size-16 items-center justify-center rounded-full bg-accent/20">
            <Sparkles className="size-8 text-primary" />
          </div>
          <h1 className="text-[28px] font-semibold leading-tight text-foreground md:text-[34px]">
            {t("entryTitle")}
          </h1>
          <p className="text-[16px] font-light text-[#666]">
            {t("entrySubtitle")}
          </p>
        </div>

        <textarea
          value={freeText}
          onChange={(e) => setFreeText(e.target.value)}
          rows={5}
          placeholder={t("freeTextPlaceholder")}
          className="w-full rounded-[12px] border border-border-input bg-white p-4 text-[16px] text-foreground"
        />

        <Button
          onClick={handleFreeTextSubmit}
          disabled={!freeText.trim() || isSubmitting}
          className="w-full"
        >
          {isSubmitting ? (
            <Spinner size="sm" className="border-white/30 border-t-white" />
          ) : (
            t("findTherapists")
          )}
        </Button>

        {/* P8 — the other door, always available */}
        <button
          type="button"
          onClick={() => {
            trackEvent("assistant_start", { mode: "questions" });
            setStage("questions");
          }}
          className="text-center text-[15px] text-primary underline-offset-4 hover:underline"
        >
          {t("preferQuestions")}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={handleBack}
            className="flex items-center gap-1.5 text-[15px] text-muted-foreground hover:text-foreground"
          >
            {/* Arrow flips in RTL so "back" points the way the eye reads */}
            <ArrowRight className="size-4 rotate-180" />
            {tCommon("back")}
          </button>
          <span className="text-[14px] tabular-nums text-muted-foreground">
            {t("stepOf", { current: stepIndex + 1, total: questions.length })}
          </span>
        </div>
        <div className="h-2 w-full rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-accent transition-all"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      <h1 className="text-[24px] font-semibold leading-tight text-foreground md:text-[28px]">
        {tTree(`${current.id}.question`)}
      </h1>
      {current.multiSelect && (
        <p className="-mt-4 text-[14px] text-muted-foreground">{t("multiSelectHint")}</p>
      )}

      <div className="flex flex-col gap-3">
        {current.options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => toggleOption(option.value)}
            className={cn(
              "rounded-[12px] border px-4 py-3.5 text-start text-[16px] transition-colors",
              selected.includes(option.value)
                ? "border-primary bg-primary/5 font-medium text-primary"
                : "border-border-input bg-white text-foreground hover:border-primary/40"
            )}
          >
            {tTree(`${current.id}.${option.value}`)}
          </button>
        ))}
      </div>

      <Button onClick={handleNext} disabled={selected.length === 0 || isSubmitting}>
        {isSubmitting ? (
          <Spinner size="sm" className="border-white/30 border-t-white" />
        ) : isLast ? (
          t("seeRecommended")
        ) : (
          t("continue")
        )}
      </Button>
    </div>
  );
}
