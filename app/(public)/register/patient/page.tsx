"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, useMemo } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { AuthLayout } from "@/components/shared/auth-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { EmailTakenHint } from "@/components/shared/email-taken-hint";
import { resolveCity, searchCities } from "@/lib/constants/israel-cities";
import { cn } from "@/lib/utils";
import {
  makePatientRegisterSchema,
  type PatientRegisterValues,
} from "@/lib/validations/auth";
import { signUpPatient, signInWithGoogle } from "../../auth/actions";
import { trackEvent } from "@/lib/analytics/events";

// `value` is persisted on the user row, so it stays in English; only the
// label is translated at render time.
const GENDER_OPTIONS = [
  { value: "female", labelKey: "genderFemale" },
  { value: "male", labelKey: "genderMale" },
  { value: "other", labelKey: "genderOther" },
] as const;

function PatientRegisterInner() {
  const t = useTranslations("authPages");
  const tAuth = useTranslations("auth");
  const tCommon = useTranslations("common");
  const router = useRouter();
  // Carries a destination through registration — the B2B gift claim (#71)
  // sends new employees here and needs them back afterwards. Same-origin only.
  const searchParams = useSearchParams();
  const rawNext = searchParams.get("next");
  const nextPath =
    rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : null;
  const [serverError, setServerError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [cityQuery, setCityQuery] = useState("");
  const [cityOpen, setCityOpen] = useState(false);
  const cityRef = useRef<HTMLDivElement>(null);

  const tValidation = useTranslations("validation");
  // Rebuilt when the language changes so messages follow the reader.
  const schema = useMemo(() => makePatientRegisterSchema(tValidation), [tValidation]);
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    getValues,
    setError,
    formState: { errors },
  } = useForm<PatientRegisterValues>({
    resolver: zodResolver(schema),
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

  const onSubmit = async (values: PatientRegisterValues) => {
    setIsLoading(true);
    setServerError("");

    const result = await signUpPatient(
      values.fullName,
      values.email,
      values.password,
      {
        dateOfBirth: values.dateOfBirth,
        gender: values.gender,
        city: values.city,
        phone: values.phone,
      },
      // Sent explicitly; the server records consent only on `true` (PRD §5.2).
      { acceptedTerms: values.acceptTerms }
    );

    if (result.success) {
      trackEvent("sign_up", { method: "email", role: "patient" });
      if (result.needsVerification) {
        // `sent=0` — the code mail failed; the code screen says so (2026-10-04).
        const verify = `/verify-email?email=${encodeURIComponent(values.email)}${
          result.codeSent === false ? "&sent=0" : ""
        }`;
        router.push(nextPath ? `${verify}&next=${encodeURIComponent(nextPath)}` : verify);
      } else if (nextPath) {
        router.push(nextPath);
      } else {
        // #13 removed the onboarding steps, so a verified patient goes
        // straight to the post-registration choice screen (#14).
        router.push("/welcome");
      }
    } else {
      setServerError(result.error ?? t("unexpectedError"));
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout progress={65}>
      <h1 className="text-[32px] md:text-[40px] font-semibold leading-tight text-foreground">
        {t("registerTitle")}
      </h1>
      <p className="mt-2 text-[16px] md:text-[18px] font-light text-[#666]">
        {t("registerSubtitle")}
      </p>

      <form onSubmit={handleSubmit(onSubmit)} className="mt-8 flex flex-col gap-5">
        <FormField label={t("fullNameLabel")} htmlFor="fullName" error={errors.fullName?.message} required>
          <Input
            id="fullName"
            placeholder={t("typeHerePlaceholder")}
            {...register("fullName")}
            aria-invalid={!!errors.fullName}
          />
        </FormField>

        <FormField label={t("emailLabel")} htmlFor="email" error={errors.email?.message} required>
          <Input
            id="email"
            type="email"
            placeholder={t("emailPlaceholder")}
            {...register("email")}
            aria-invalid={!!errors.email}
          />
          {/* Client notes 2026-10-04 — say it now, not after the whole form. */}
          <EmailTakenHint
            email={watch("email")}
            loginHref={nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : "/login"}
          />
        </FormField>

        <FormField label={tAuth("password")} htmlFor="password" error={errors.password?.message} required>
          <PasswordInput
            id="password"
            placeholder={t("typeHerePlaceholder")}
            {...register("password")}
            aria-invalid={!!errors.password}
          />
        </FormField>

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
                // Only a listed city is accepted. A near-spelling ("קרית",
                // an apostrophe for a geresh) snaps to the list's own form;
                // anything else is left for validation to flag.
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
                      className="w-full px-4 py-2 text-right text-[15px] text-foreground transition-colors hover:bg-muted"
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

        {/* Legal age gate (#12). Checkbox comes first in the DOM so it sits on
            the visual right, next to its label. */}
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

        {/* Consent to the Terms of Use and Privacy Policy — required */}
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

        <Button type="submit" className="w-full" disabled={isLoading}>
          {isLoading ? (
            <Spinner size="sm" className="border-white/30 border-t-white" />
          ) : (
            t("continue")
          )}
        </Button>
      </form>

      <div className="my-6 flex items-center gap-4">
        <div className="h-px flex-1 bg-border-input" />
        <span className="text-[14px] text-muted-foreground">{tCommon("or")}</span>
        <div className="h-px flex-1 bg-border-input" />
      </div>

      {/* #12 — register with Google */}
      <Button
        type="button"
        variant="outline"
        className="w-full border-border-input bg-[#F7F7F7] text-[14px] font-normal"
        onClick={async () => {
          // The consent covers every way in, Google included.
          if (getValues("acceptTerms") !== true) {
            setError("acceptTerms", { message: tValidation("acceptTermsRequired") });
            return;
          }
          const result = await signInWithGoogle().catch(() => null);
          if (result?.url) window.location.assign(result.url);
          else setServerError(t("googleSignUpError"));
        }}
      >
        {tAuth("googleSignIn")}
      </Button>
    </AuthLayout>
  );
}

export default function PatientRegisterPage() {
  return (
    <Suspense fallback={null}>
      <PatientRegisterInner />
    </Suspense>
  );
}
