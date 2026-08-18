"use client";

import { useState, useMemo } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { makePricingSchema } from "@/lib/validations/practitioner-onboarding";
type PricingValues = { pricingModel: "per_treatment" | "per_heali_package"; price: string };
import { savePricing } from "../actions";

interface StepPricingProps {
  initialValues: { pricingModel: string; price: string } | null;
  onNext: (values: PricingValues) => void;
  onBack: (values: Partial<PricingValues>) => void;
}

// `value` is the persisted pricing_model; the label/description are i18n keys
// inside the onboarding.practitioner namespace.
const PRICING_MODELS = [
  {
    value: "per_treatment",
    labelKey: "pricePerTreatment",
    descriptionKey: "pricingModelPerTreatmentDescription",
  },
  {
    value: "per_heali_package",
    labelKey: "pricingModelPackageLabel",
    descriptionKey: "pricingModelPackageDescription",
  },
];

export function StepPricing({ initialValues, onNext, onBack }: StepPricingProps) {
  const t = useTranslations("onboarding.practitioner");
  const tCommon = useTranslations("common");
  const [isLoading, setIsLoading] = useState(false);
  const [serverError, setServerError] = useState("");

  const tValidation = useTranslations("validation");
  // Rebuilt when the language changes so messages follow the reader.
  const schema = useMemo(() => makePricingSchema(tValidation), [tValidation]);
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    getValues,
    formState: { errors },
  } = useForm<PricingValues>({
    resolver: zodResolver(schema),
    defaultValues: initialValues
      ? { pricingModel: initialValues.pricingModel as PricingValues["pricingModel"], price: initialValues.price }
      : undefined,
  });

  const selectedModel = watch("pricingModel");

  // Preserve in-progress pricing form on back: only attempt the DB save
  // when both fields have something, so we don't push partial garbage.
  const handleBack = async () => {
    const values = getValues();
    if (values.pricingModel && values.price) {
      await savePricing(values.pricingModel, values.price).catch(() => {});
    }
    onBack(values);
  };

  const onSubmit = async (values: PricingValues) => {
    setIsLoading(true);
    setServerError("");
    const result = await savePricing(values.pricingModel, values.price);
    if (result.success) {
      onNext(values);
    } else {
      setServerError(result.error ?? tCommon("error"));
    }
    setIsLoading(false);
  };

  return (
    <div className="flex flex-col">
      <h1 className="text-[36px] font-semibold leading-tight text-foreground">
        {t("pricingTitle")}
      </h1>
      <p className="mt-2 text-[18px] font-light text-[#666]">
        {t("pricingSubtitle")}
      </p>

      <form onSubmit={handleSubmit(onSubmit)} className="mt-8 flex flex-col gap-5">
        <FormField
          label={t("pricingModel")}
          htmlFor="pricingModel"
          error={errors.pricingModel?.message}
          required
        >
          <div className="flex flex-col gap-4">
            {PRICING_MODELS.map((model, idx) => (
              <div key={model.value} className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setValue("pricingModel", model.value as PricingValues["pricingModel"], {
                      shouldValidate: true,
                    })
                  }
                  className={`w-full rounded-[10px] border px-4 py-3 text-[15px] transition-colors ${
                    selectedModel === model.value
                      ? "border-primary bg-primary/5 font-medium text-primary"
                      : "border-border-input bg-white text-foreground hover:border-primary/40"
                  }`}
                >
                  {t(model.labelKey)}
                </button>
                <p className="text-[13px] font-light leading-snug text-[#666]">
                  {t(model.descriptionKey)}
                </p>
                {/* Price field rendered between the first and second options
                    so it sits in the middle of the form rather than at the bottom. */}
                {idx === 0 && (
                  <FormField
                    label={t("priceLabel")}
                    htmlFor="price"
                    error={errors.price?.message}
                    required
                  >
                    <Input
                      id="price"
                      type="number"
                      min="0"
                      step="1"
                      placeholder={t("typeHerePlaceholder")}
                      {...register("price")}
                      aria-invalid={!!errors.price}
                    />
                  </FormField>
                )}
              </div>
            ))}
          </div>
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
