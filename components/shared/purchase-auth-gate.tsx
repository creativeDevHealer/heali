"use client";

import { useEffect, useRef, useState, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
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
import { signUpPatient, signInWithGoogle } from "@/app/(public)/auth/actions";
import { trackEvent } from "@/lib/analytics/events";
import { rememberReturnPath } from "@/lib/auth/return-path";

const GENDER_OPTIONS = [
  { value: "female", labelKey: "genderFemale" },
  { value: "male", labelKey: "genderMale" },
  { value: "other", labelKey: "genderOther" },
] as const;

export interface PurchaseSummaryLine {
  label: string;
  value: string;
}

/**
 * Registration gate before payment — patient notes P40–P44.
 *
 * Shown in place, on top of the purchase the patient already configured, rather
 * than bouncing them to `/register` and losing it. The summary above the form is
 * what makes that work: they can see exactly what they're signing up to pay for
 * (P42), and the scenario decides its lines — appointment, appointment +
 * package, or package alone.
 *
 * A patient who is already signed in never sees this (P44); the caller only
 * renders it when there is no session.
 */
export function PurchaseAuthGate({
  summaryTitle,
  summaryLines,
  returnPath,
  onAuthenticated,
}: {
  summaryTitle: string;
  summaryLines: PurchaseSummaryLine[];
  /**
   * Where to come back to after email verification, logging in to an existing
   * account or signing in with Google — the same purchase, ready to pay.
   */
  returnPath: string;
  onAuthenticated: () => void;
}) {
  const t = useTranslations("authGate");
  const tPages = useTranslations("authPages");
  const router = useRouter();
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

    if (!result.success) {
      setServerError(result.error ?? t("unexpectedError"));
      setIsLoading(false);
      return;
    }
    trackEvent("sign_up", { method: "email", role: "patient", context: "checkout" });

    // P44 — verification is the same flow as any other registration; the
    // purchase context rides along in `next` so they land back here.
    if (result.needsVerification) {
      router.push(
        `/verify-email?email=${encodeURIComponent(values.email)}&next=${encodeURIComponent(
          returnPath
        )}${result.codeSent === false ? "&sent=0" : ""}`
      );
      return;
    }

    // Already verified — continue the purchase without leaving the page.
    onAuthenticated();
    setIsLoading(false);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* P42 — the purchase summary, so they know what they're signing up for */}
      <div className="rounded-[12px] border border-border bg-white p-4">
        <h3 className="mb-3 text-[16px] font-medium text-foreground">{summaryTitle}</h3>
        <dl className="flex flex-col gap-2 text-[15px]">
          {summaryLines.map((line) => (
            <div key={line.label} className="flex justify-between gap-3">
              <dd className="text-end font-medium text-foreground">{line.value}</dd>
              <dt className="shrink-0 text-muted-foreground">{line.label}</dt>
            </div>
          ))}
        </dl>
      </div>

      {/* P41 — the exact title and subtitle */}
      <div>
        <h2 className="text-[26px] font-semibold leading-tight text-foreground md:text-[32px]">
          {t("title")}
        </h2>
        <p className="mt-1 text-[16px] font-light text-[#666]">{t("subtitle")}</p>
      </div>

      {/* P43 — every field is mandatory */}
      <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-5">
        <FormField
          label={t("fullNameLabel")}
          htmlFor="gateFullName"
          error={errors.fullName?.message}
          required
        >
          <Input
            id="gateFullName"
            placeholder={t("typeHerePlaceholder")}
            {...register("fullName")}
            aria-invalid={!!errors.fullName}
          />
        </FormField>

        <FormField
          label={t("emailLabel")}
          htmlFor="gateEmail"
          error={errors.email?.message}
          required
        >
          <Input
            id="gateEmail"
            type="email"
            placeholder={t("emailPlaceholder")}
            {...register("email")}
            aria-invalid={!!errors.email}
          />
          {/* Client notes 2026-10-04 — an existing account logs in and comes
              straight back to this purchase. */}
          <EmailTakenHint
            email={watch("email")}
            loginHref={`/login?next=${encodeURIComponent(returnPath)}`}
          />
        </FormField>

        <FormField
          label={t("passwordLabel")}
          htmlFor="gatePassword"
          error={errors.password?.message}
          required
        >
          <PasswordInput
            id="gatePassword"
            placeholder={t("typeHerePlaceholder")}
            {...register("password")}
            aria-invalid={!!errors.password}
          />
        </FormField>

        <FormField
          label={t("dateOfBirthLabel")}
          htmlFor="gateDateOfBirth"
          error={errors.dateOfBirth?.message}
          required
        >
          <Input
            id="gateDateOfBirth"
            type="date"
            {...register("dateOfBirth")}
            aria-invalid={!!errors.dateOfBirth}
          />
        </FormField>

        <FormField
          label={t("genderLabel")}
          htmlFor="gateGender"
          error={errors.gender?.message}
          required
        >
          <div className="flex gap-3">
            {GENDER_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setValue("gender", opt.value, { shouldValidate: true })}
                aria-pressed={selectedGender === opt.value}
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

        <FormField label={t("cityLabel")} htmlFor="gateCity" error={errors.city?.message} required>
          <div className="relative" ref={cityRef}>
            <Input
              id="gateCity"
              autoComplete="off"
              placeholder={t("cityPlaceholder")}
              value={cityQuery}
              onChange={(e) => {
                setCityQuery(e.target.value);
                setCityOpen(true);
                setValue("city", e.target.value, { shouldValidate: true });
              }}
              onFocus={() => setCityOpen(true)}
              onBlur={() => {
                // Only a listed city is accepted — see the registration form.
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

        <FormField
          label={t("phoneLabel")}
          htmlFor="gatePhone"
          error={errors.phone?.message}
          required
        >
          <Input
            id="gatePhone"
            type="tel"
            placeholder={t("typeHerePlaceholder")}
            {...register("phone")}
            aria-invalid={!!errors.phone}
          />
        </FormField>

        {/* Checkbox first in the DOM so it sits on the visual right */}
        <div>
          <label className="flex items-start gap-3 text-[15px] text-foreground">
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0 accent-primary"
              {...register("isOver18")}
              aria-invalid={!!errors.isOver18}
            />
            <span>{t("over18")}</span>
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
              {tPages.rich("termsConsentLinks", {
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
            t("continueToPayment")
          )}
        </Button>
      </form>

      <div className="flex items-center gap-4">
        <div className="h-px flex-1 bg-border-input" />
        <span className="text-[14px] text-muted-foreground">{t("or")}</span>
        <div className="h-px flex-1 bg-border-input" />
      </div>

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
          // QA 2026-09-28 — Google always returns to /auth/callback, which
          // used to land the patient on their home page with the appointment
          // gone. The callback sends them back here instead.
          rememberReturnPath(returnPath);
          const result = await signInWithGoogle().catch(() => null);
          if (result?.url) window.location.assign(result.url);
          else setServerError(t("googleError"));
        }}
      >
        {t("googleSignUp")}
      </Button>

      {/* P43 — the way out for someone who already has an account */}
      <p className="text-center text-[15px] text-muted-foreground">
        {t("haveAccount")}{" "}
        <Link
          href={`/login?next=${encodeURIComponent(returnPath)}`}
          className="text-primary underline-offset-4 hover:underline"
        >
          {t("logIn")}
        </Link>
      </p>
    </div>
  );
}
