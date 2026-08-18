import { z } from "zod";
import type { Translator } from "./auth";

/** Patient onboarding schemas. Factories for the reason described in ./auth. */

export function makePersonalDetailsSchema(t: Translator) {
  return z.object({
    fullName: z.string().min(2, t("required")),
    dateOfBirth: z.string().min(1, t("required")),
    gender: z.enum(["male", "female", "other"], { error: t("selectGender") }),
    city: z.string().min(1, t("required")),
    phone: z.string().min(9, t("invalidPhone")),
  });
}
export type PersonalDetailsValues = z.infer<ReturnType<typeof makePersonalDetailsSchema>>;

export function makeQuestionnaireSchema(t: Translator) {
  return z.object({
    responses: z
      .record(z.string(), z.string())
      .refine((val) => Object.keys(val).length > 0, {
        message: t("answerAtLeastOne"),
      }),
  });
}
export type QuestionnaireValues = z.infer<ReturnType<typeof makeQuestionnaireSchema>>;
