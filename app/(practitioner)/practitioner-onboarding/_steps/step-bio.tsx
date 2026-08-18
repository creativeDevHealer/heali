"use client";

import { useState, useMemo } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { makeBioSchema, type BioValues } from "@/lib/validations/practitioner-onboarding";
import { saveBio } from "../actions";

interface StepBioProps {
  initialValues: { bio: string; certificationDescription?: string } | null;
  onNext: (values: BioValues) => void;
  onBack: (values: Partial<BioValues>) => void;
}

export function StepBio({ initialValues, onNext, onBack }: StepBioProps) {
  const t = useTranslations("onboarding.practitioner");
  const tCommon = useTranslations("common");
  const [isLoading, setIsLoading] = useState(false);
  const [serverError, setServerError] = useState("");

  const tValidation = useTranslations("validation");
  // Rebuilt when the language changes so messages follow the reader.
  const schema = useMemo(() => makeBioSchema(tValidation), [tValidation]);
  const {
    register,
    handleSubmit,
    watch,
    getValues,
    formState: { errors },
  } = useForm<BioValues>({
    resolver: zodResolver(schema),
    defaultValues: initialValues ?? { bio: "", certificationDescription: "" },
  });

  const bioLength = watch("bio")?.length ?? 0;

  const onSubmit = async (values: BioValues) => {
    setIsLoading(true);
    setServerError("");
    const result = await saveBio(values.bio, values.certificationDescription);
    if (result.success) {
      onNext(values);
    } else {
      setServerError(result.error ?? tCommon("error"));
    }
    setIsLoading(false);
  };

  // Preserve in-progress values when navigating back: persist to DB
  // best-effort and hand them to the parent so re-entering this step
  // shows what the user had typed.
  const handleBack = async () => {
    const values = getValues();
    if (values.bio || values.certificationDescription) {
      await saveBio(values.bio ?? "", values.certificationDescription ?? "").catch(() => {});
    }
    onBack(values);
  };

  return (
    <div className="flex flex-col">
      <h1 className="text-[36px] font-semibold leading-tight text-foreground">
        {t("bioStepTitle")}
      </h1>
      <p className="mt-2 text-[18px] font-light text-[#666]">
        {t("bioStepSubtitle")}
      </p>

      <form onSubmit={handleSubmit(onSubmit)} className="mt-8 flex flex-col gap-5">
        <FormField
          label={t("aboutLabel")}
          htmlFor="bio"
          error={errors.bio?.message}
          required
        >
          <textarea
            id="bio"
            placeholder={t("bioPlaceholder")}
            {...register("bio")}
            className="min-h-[157px] w-full rounded-[10px] border border-border-input bg-white px-4 py-3 text-[15px] text-foreground placeholder:text-[#666] focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            aria-invalid={!!errors.bio}
          />
          <span className={`text-[13px] ${bioLength < 50 ? "text-[#666]" : "text-accent"}`}>
            {t("bioMinChars", { count: bioLength })}
          </span>
        </FormField>

        <FormField
          label={t("certificationLabel")}
          htmlFor="certificationDescription"
          error={errors.certificationDescription?.message}
          required
        >
          <textarea
            id="certificationDescription"
            placeholder={t("certificationPlaceholder")}
            {...register("certificationDescription")}
            className="min-h-[157px] w-full rounded-[10px] border border-border-input bg-white px-4 py-3 text-[15px] text-foreground placeholder:text-[#666] focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            aria-invalid={!!errors.certificationDescription}
          />
        </FormField>

        {serverError && (
          <p className="text-[14px] text-destructive">{serverError}</p>
        )}

        <div className="mt-4 flex gap-3">
          <Button type="submit" className="flex-1" disabled={isLoading}>
            {isLoading ? (
              <Spinner size="sm" className="border-white/30 border-t-white" />
            ) : (
              t("continue")
            )}
          </Button>
          <Button type="button" variant="secondary" className="bg-[#F4F7F7]" onClick={handleBack}>
            {t("back")}
          </Button>
        </div>
      </form>
    </div>
  );
}
