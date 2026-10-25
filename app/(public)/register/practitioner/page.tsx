"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, useMemo } from "react";
import { ISRAEL_CITIES } from "@/lib/constants/israel-cities";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import { ClinicAddressField } from "@/components/shared/clinic-address-field";
import { AuthLayout } from "@/components/shared/auth-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { EmailTakenHint } from "@/components/shared/email-taken-hint";
import {
  makePractitionerRegisterSchema,
  type PractitionerRegisterValues,
} from "@/lib/validations/auth";
import { signUpPractitioner } from "../../auth/actions";
import { trackEvent } from "@/lib/analytics/events";
import { BECOME_PRACTITIONER_PATH } from "@/lib/auth/practitioner-capability";

// Client notes 2026-10-25 — an email that already has an account logs in and
// lands on joining as a therapist with that account; a therapist's own account
// is sent on from there to its area.
const JOIN_WITH_ACCOUNT_LOGIN = `/login?next=${encodeURIComponent(BECOME_PRACTITIONER_PATH)}`;

// lat/lng: set when the address was picked from Google Places (map view).
type ClinicAddress = { city: string; street: string; lat?: number; lng?: number };

// Therapist notes #6 — "Other" is removed for therapists; patients keep it
// (the patient form has its own list).
const GENDER_OPTIONS = [
  { value: "male", labelKey: "genderMale" },
  { value: "female", labelKey: "genderFemale" },
] as const;

export default function PractitionerRegisterPage() {
  const t = useTranslations("registerPractitioner");
  const tPages = useTranslations("authPages");
  const tJoin = useTranslations("becomePractitioner.registerHint");
  const router = useRouter();
  const [serverError, setServerError] = useState("");
  const [canResume, setCanResume] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // Clinic addresses state — multiple clinics, each with city + street
  const [addresses, setAddresses] = useState<ClinicAddress[]>([{ city: "", street: "" }]);
  const [homeVisits, setHomeVisits] = useState(false);

  const tValidation = useTranslations("validation");
  // Rebuilt when the language changes so messages follow the reader.
  const schema = useMemo(() => makePractitionerRegisterSchema(tValidation), [tValidation]);
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<PractitionerRegisterValues>({
    resolver: zodResolver(schema),
    defaultValues: { clinicAddresses: [{ city: "", street: "" }], homeVisits: false },
  });

  // Sync addresses state with form
  useEffect(() => {
    // #7 — a row counts once it has a city; the street is optional.
    const valid = addresses
      .filter((a) => a.city.trim())
      // QA 2026-09-28 §4 — Places coordinates travel with the address, when
      // there are any, so the clinic can be pinned on the map.
      .map((a) => ({ city: a.city.trim(), street: a.street.trim(), lat: a.lat, lng: a.lng }));
    setValue("clinicAddresses", valid, { shouldValidate: valid.length > 0 || homeVisits });
  }, [addresses, homeVisits, setValue]);

  useEffect(() => {
    setValue("homeVisits", homeVisits);
  }, [homeVisits, setValue]);

  const updateAddress = (index: number, patch: Partial<ClinicAddress>) => {
    setAddresses((prev) => prev.map((a, i) => (i === index ? { ...a, ...patch } : a)));
  };

  const addClinic = () => {
    setAddresses((prev) => [...prev, { city: "", street: "" }]);
  };

  const removeClinic = (index: number) => {
    setAddresses((prev) => prev.filter((_, i) => i !== index));
  };

  // Cities already used by the other clinic rows, so the same city cannot be
  // picked twice for one therapist.
  const citiesTakenBy = (currentIndex: number) =>
    addresses.filter((_, i) => i !== currentIndex).map((a) => a.city);

  const selectedGender = watch("gender");

  const onSubmit = async (values: PractitionerRegisterValues) => {
    setIsLoading(true);
    setServerError("");
    setCanResume(false);

    const result = await signUpPractitioner(
      values.fullName,
      values.email,
      values.password,
      values.phone,
      values.clinicAddresses,
      values.homeVisits,
      values.gender,
      // Sent explicitly; the server records consent only on `true` (PRD §5.2).
      { acceptedTerms: values.acceptTerms }
    );

    if (result.success) {
      trackEvent("sign_up", { method: "email", role: "practitioner" });
      // `sent=0` — the code mail failed; the code screen says so (2026-10-04).
      router.push(
        `/verify-email?email=${encodeURIComponent(values.email)}${
          result.codeSent === false ? "&sent=0" : ""
        }`
      );
    } else {
      setServerError(result.error ?? t("unexpectedError"));
      setCanResume(result.canResume ?? false);
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout progress={25}>
      <h1 className="text-[32px] md:text-[40px] font-semibold leading-tight text-foreground">
        {t("title")}
      </h1>
      <p className="mt-2 text-[16px] md:text-[18px] font-light text-[#666]">
        {t("subtitle")}
      </p>

      <form onSubmit={handleSubmit(onSubmit)} className="mt-8 flex flex-col gap-5">
        <FormField label={t("fullName")} htmlFor="fullName" error={errors.fullName?.message} required>
          <Input id="fullName" placeholder={t("typeHerePlaceholder")} {...register("fullName")} aria-invalid={!!errors.fullName} />
        </FormField>

        <FormField label={t("email")} htmlFor="email" error={errors.email?.message} required>
          <Input id="email" type="email" placeholder={t("emailPlaceholder")} {...register("email")} aria-invalid={!!errors.email} />
          {/* Client notes 2026-10-04 — say it now, not after the whole form. */}
          {/* Client notes 2026-10-25 — "log in" continues into joining as a
              therapist with that account. */}
          <EmailTakenHint
            email={watch("email")}
            loginHref={JOIN_WITH_ACCOUNT_LOGIN}
            note={tJoin("existingAccountNote")}
          />
        </FormField>

        {/* Client notes 2026-10-04 — show/hide toggle on both password fields. */}
        <FormField label={t("password")} htmlFor="password" error={errors.password?.message} required>
          <PasswordInput id="password" autoComplete="new-password" placeholder={t("typeHerePlaceholder")} {...register("password")} aria-invalid={!!errors.password} />
        </FormField>

        <FormField label={t("confirmPassword")} htmlFor="confirmPassword" error={errors.confirmPassword?.message} required>
          <PasswordInput id="confirmPassword" autoComplete="new-password" placeholder={t("typeHerePlaceholder")} {...register("confirmPassword")} aria-invalid={!!errors.confirmPassword} />
        </FormField>

        <FormField label={t("phone")} htmlFor="phone" error={errors.phone?.message} required>
          <Input id="phone" type="tel" placeholder={t("typeHerePlaceholder")} {...register("phone")} aria-invalid={!!errors.phone} />
        </FormField>

        {/* Gender */}
        <FormField label={t("gender")} htmlFor="gender" error={errors.gender?.message} required>
          <div className="flex gap-3">
            {GENDER_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setValue("gender", opt.value, { shouldValidate: true })}
                className={`flex-1 rounded-[10px] border px-4 py-3 text-[15px] transition-colors ${
                  selectedGender === opt.value
                    ? "border-primary bg-primary/5 font-medium text-primary"
                    : "border-border-input bg-white text-foreground hover:border-primary/40"
                }`}
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>
        </FormField>

        {/* Clinic addresses — multiple clinics, each with city + street */}
        <FormField
          label={t("clinicLocation")}
          htmlFor="clinic-0-city"
          error={errors.clinicAddresses?.message}
        >
          <div className="flex flex-col gap-3">
            {addresses.map((addr, index) => (
              <div
                key={index}
                className="flex flex-col gap-2 rounded-[12px] border border-border-input bg-white p-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-muted-foreground">
                    {t("clinicNumber", { number: index + 1 })}
                  </span>
                  {addresses.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeClinic(index)}
                      className="text-muted-foreground hover:text-destructive"
                      aria-label={t("removeClinic")}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>

                {/* #7 — Google Places when the key is configured, the static
                    city list until then. Street is optional either way. */}
                <ClinicAddressField
                  value={addr}
                  onChange={(patch) => updateAddress(index, patch)}
                  fallbackCities={ISRAEL_CITIES}
                  excludeCities={citiesTakenBy(index)}
                  inputId={`clinic-${index}-city`}
                  cityPlaceholder={t("cityPlaceholder")}
                  streetPlaceholder={t("streetPlaceholder")}
                />
              </div>
            ))}

            <button
              type="button"
              onClick={addClinic}
              className="flex items-center justify-center gap-2 rounded-[10px] border border-dashed border-primary/40 bg-primary/5 px-4 py-3 text-[14px] font-medium text-primary hover:bg-primary/10 transition-colors"
            >
              <Plus className="size-4" />
              {t("addAnotherClinic")}
            </button>

            <label className="flex items-center gap-3 rounded-[10px] border border-border-input bg-white px-4 py-3 cursor-pointer hover:border-primary/40 transition-colors">
              <input
                type="checkbox"
                checked={homeVisits}
                onChange={(e) => setHomeVisits(e.target.checked)}
                className="size-4 accent-primary"
              />
              <span className="text-[14px] text-foreground">{t("homeVisits")}</span>
            </label>
          </div>
        </FormField>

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

        {serverError && (
          <div className="flex flex-col gap-2">
            {/* Client notes 2026-10-25 — an address that already has an account
                (most often a patient's) isn't a dead end: log in and join as a
                therapist with that same account. */}
            <p className="text-[14px] text-destructive">
              {canResume ? tJoin("emailRegistered") : serverError}
            </p>
            {canResume && (
              <Button
                type="button"
                variant="secondary"
                className="h-auto min-h-[48px] w-full whitespace-normal border border-primary/20 bg-accent/10 py-2 text-primary"
                onClick={() => router.push(JOIN_WITH_ACCOUNT_LOGIN)}
              >
                {tJoin("loginAndJoin")}
              </Button>
            )}
          </div>
        )}

        <div className="mt-4 flex gap-3">
          <Button type="submit" className="flex-1" disabled={isLoading}>
            {isLoading ? (
              <Spinner size="sm" className="border-white/30 border-t-white" />
            ) : (
              t("continue")
            )}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="bg-[#F4F7F7]"
            // Back to the therapist gate this form is reached from — /register
            // redirects to the PATIENT sign-up (client notes 2026-10-25).
            onClick={() => router.push("/for-therapists")}
          >
            {t("back")}
          </Button>
        </div>
      </form>
    </AuthLayout>
  );
}
