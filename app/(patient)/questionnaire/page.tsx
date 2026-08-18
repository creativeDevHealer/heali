"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AuthLayout } from "@/components/shared/auth-layout";
import { AssistantFlow } from "./assistant-flow";

/**
 * The Heali Assistant — patient notes P6, P7 and P8.
 *
 * P6 moved this out of patient onboarding to its own route, so it can be taken
 * whenever the patient wants. The assistant banner (P2) links here, with
 * `?mode=questions` when the patient picked the questionnaire path from the
 * popup and `?mode=ai` (or nothing) for the free-text path.
 */
function QuestionnaireInner() {
  const params = useSearchParams();
  const mode = params.get("mode");

  return (
    <AuthLayout>
      <AssistantFlow initialMode={mode === "questions" ? "questions" : "ai"} />
    </AuthLayout>
  );
}

export default function QuestionnairePage() {
  return (
    <Suspense fallback={null}>
      <QuestionnaireInner />
    </Suspense>
  );
}
