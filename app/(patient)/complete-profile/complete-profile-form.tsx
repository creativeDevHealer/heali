"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { AuthLayout } from "@/components/shared/auth-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { resolveCity, searchCities } from "@/lib/constants/israel-cities";
import { cn } from "@/lib/utils";
import { trackEvent } from "@/lib/analytics/events";
import {
  makePatientCompletionSchema,
  type PatientCompletionValues,
} from "@/lib/validations/auth";
import { signOut } from "@/app/(public)/auth/actions";
import { completePatientProfile } from "./actions";

// `value` is persisted on patient_profiles.gender, so it stays in English;
// only the label is translated.
const GENDER_OPTIONS = [
  { value: "female", labelKey: "genderFemale" },
  { value: "male", labelKey: "genderMale" },
  { value: "other", labelKey: "genderOther" },
] as const;

export interface CompleteProfileDefaults {
  dateOfBirth: string;
  gender: PatientCompletionValues["gender"] | "";
  city: string;
  phone: string;
}

/**
 * The registration questions a Google sign-up never answered — PRD §5.2, §6.1.
 * Same fields and the same rules as the email registration form; whatever the
 * account already holds (e.g. a phone saved earlier) is filled in.
 */
export function CompleteProfileForm({
  defaults,
  next,
}: {
  defaults: CompleteProfileDefaults;
  /** Where the patient was going when they were stopped here (same-origin). */
  next: string | null;
}) {
  const t = useTranslations("authPages");
  const tComplete = useTranslations("securityPlus.completeProfile");
  const tNav = useTranslations("nav");
  const tValidation = useTranslations("validation");
  const router = useRouter();
  const [serverError, setServerError] = useState("");
  const [cityQuery, setCityQuery] = useState(defaults.city);
  const [cityOpen, setCityOpen] = useState(false);
  const cityRef = useRef<HTMLDivElement>(null);

  // Rebuilt when the language changes so messages follow the reader.
  const schema = useMemo(() => makePatientCompletionSchema(tValidation), [tValidation]);
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<PatientCompletionValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      dateOfBirth: defaults.dateOfBirth,
      gender: defaults.gender || undefined,
      city: defaults.city,
      phone: defaults.phone,
    },
  });

  const selectedGender = watch("gender");

  // Close the city dropdown when focus moves elsewhere on the page.
  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (cityRef.current && !cityRef.current.contains(e.target as Node)) {
        setCityOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const cityResults = searchCities(cityQuery);

  // Nothing cached to update optimistically — the account isn't usable until
  // the server has recorded this, so the page waits for it and moves on.
  const complete = useMutation({
    mutationFn: (values: PatientCompletionValues) =>
      completePatientProfile({
        acceptTerms: values.acceptTerms,
        isOver18: values.isOver18,
        dateOfBirth: values.dateOfBirth,
        gender: values.gender,
        city: values.city,
        phone: values.phone,
      }),
    onMutate: () => setServerError(""),
    onSuccess: (result) => {
      if (!result.success) {
        setServerError(result.error ?? t("unexpectedError"));
        return;
      }
      trackEvent("sign_up", { method: "google", role: "patient" });
      router.replace(next ?? "/welcome");
    },
    onError: () => setServerError(t("unexpectedError")),
  });

  const isSaving = complete.isPending || complete.data?.success === true;

  return (
    <AuthLayout progress={90}>
      <h1 className="text-[32px] md:text-[40px] font-semibold leading-tight text-foreground">
        {tComplete("title")}
      </h1>
      <p className="mt-2 text-[16px] md:text-[18px] font-light text-[#666]">
        {tComplete("subtitle")}
      </p>

      <form
        onSubmit={handleSubmit((values) => complete.mutate(values))}
        className="mt-8 flex flex-col gap-5"
      >
        <FormField label={t("dateOfBirthLabel")} htmlFor="dateOfBirth" error={errors.dateOfBirth?.message} required>
          <Input
            id="dateOfBirth"
            type="date"
            {...register("dateOfBirth")}
            aria-invalid={!!errors.dateOfBirth}
          />
        </FormField>

        <FormField label={t("genderLabel")} htmlFor="gender" error={errors.gender?.message} required>
          <div className="flex gap-3">
            {GENDER_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setValue("gender", opt.value, { shouldValidate: true })}
                className={cn(
                  "flex-1 rounded-[10px] border px-4 py-3 text-[15px] transition-colors",
                  selectedGender === opt.value
                    ? "border-primary bg-primary/5 font-medium text-primary"
                    : "border-border-input bg-white text-foreground hover:border-primary/40"
                )}
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>
        </FormField>

        <FormField label={t("cityLabel")} htmlFor="city" error={errors.city?.message} required>
          <div className="relative" ref={cityRef}>
            <Input
              id="city"
              autoComplete="off"
              placeholder={t("cityPlaceholder")}
              value={cityQuery}
              onChange={(e) => {
                setCityQuery(e.target.value);
                setCityOpen(true);
                // Keep the form value in sync so a typed-but-unpicked city
                // still validates rather than silently submitting empty.
                setValue("city", e.target.value, { shouldValidate: true });
              }}
              onFocus={() => setCityOpen(true)}
              onBlur={() => {
                // Only a listed city is accepted; a near-spelling snaps to the
                // list's own form, anything else is left for validation.
                const match = resolveCity(cityQuery);
                if (match) {
                  setCityQuery(match);
                  setValue("city", match, { shouldValidate: true });
                } else if (cityQuery) {
                  setValue("city", cityQuery, { shouldValidate: true });
                }
              }}
              aria-invalid={!!errors.city}
            />
            {cityOpen && cityResults.length > 0 && (
              <ul className="absolute z-20 mt-1 max-h-[220px] w-full overflow-auto rounded-[10px] border border-border-input bg-white py-1 shadow-lg">
                {cityResults.map((city) => (
                  <li key={city}>
                    <button
                      type="button"
                      className="w-full px-4 py-2 text-start text-[15px] text-foreground transition-colors hover:bg-muted"
                      // Keeps focus in the input, so its blur check doesn't
                      // run on the half-typed text before this pick lands.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setCityQuery(city);
                        setValue("city", city, { shouldValidate: true });
                        setCityOpen(false);
                      }}
                    >
                      {city}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </FormField>

        <FormField label={t("phoneLabel")} htmlFor="phone" error={errors.phone?.message} required>
          <Input
            id="phone"
            type="tel"
            placeholder={t("typeHerePlaceholder")}
            {...register("phone")}
            aria-invalid={!!errors.phone}
          />
        </FormField>

        {/* Legal age gate. Checkbox first in the DOM so it sits on the visual
            right, next to its label. */}
        <div>
          <label className="flex items-start gap-3 text-[15px] text-foreground">
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0 accent-primary"
              {...register("isOver18")}
              aria-invalid={!!errors.isOver18}
            />
            <span>{t("over18Confirm")}</span>
          </label>
          {errors.isOver18 && (
            <p className="mt-1 text-[14px] text-destructive">{errors.isOver18.message}</p>
          )}
        </div>

        {/* Consent to the Terms of Use and Privacy Policy — required, and sent
            to the server as its own value. */}
        <div>
          <label className="flex items-start gap-3 text-[15px] text-foreground">
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0 accent-primary"
              {...register("acceptTerms")}
              aria-invalid={!!errors.acceptTerms}
            />
            <span>
              {t.rich("termsConsentLinks", {
                terms: (chunks) => (
                  <Link href="/terms" target="_blank" className="font-medium text-primary underline">
                    {chunks}
                  </Link>
                ),
                privacy: (chunks) => (
                  <Link href="/privacy" target="_blank" className="font-medium text-primary underline">
                    {chunks}
                  </Link>
                ),
              })}
            </span>
          </label>
          {errors.acceptTerms && (
            <p className="mt-1 text-[14px] text-destructive">{errors.acceptTerms.message}</p>
          )}
        </div>

        {serverError && <p className="text-[14px] text-destructive">{serverError}</p>}

        <Button type="submit" className="w-full" disabled={isSaving}>
          {isSaving ? (
            <Spinner size="sm" className="border-white/30 border-t-white" />
          ) : (
            tComplete("submit")
          )}
        </Button>
      </form>

      {/* Held here until this is done, so the way out is offered too. */}
      <form action={signOut} className="mt-6 flex items-center justify-center gap-2 text-[14px]">
        <span className="text-muted-foreground">{tComplete("notYou")}</span>
        <button type="submit" className="font-medium text-primary hover:underline">
          {tNav("logout")}
        </button>
      </form>
    </AuthLayout>
  );
}
