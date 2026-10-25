"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Plus, Trash2, UserCheck } from "lucide-react";
import { ISRAEL_CITIES } from "@/lib/constants/israel-cities";
import { ClinicAddressField } from "@/components/shared/clinic-address-field";
import { AuthLayout } from "@/components/shared/auth-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import {
  makePractitionerUpgradeSchema,
  type PractitionerUpgradeValues,
} from "@/lib/validations/auth";
import { trackEvent } from "@/lib/analytics/events";
import { becomePractitioner } from "./actions";

// lat/lng: set when the address was picked from Google Places (map view).
type ClinicAddress = { city: string; street: string; lat?: number; lng?: number };

// Therapist notes #6 — therapists are Male / Female only.
const GENDER_OPTIONS = [
  { value: "male", labelKey: "genderMale" },
  { value: "female", labelKey: "genderFemale" },
] as const;

interface BecomePractitionerFormProps {
  fullName: string;
  email: string;
  phone: string;
  gender?: "male" | "female";
}

/**
 * The therapist registration form without the account half — client notes
 * 2026-10-25. Name and email are the signed-in account's and shown read-only;
 * the phone is prefilled from the patient profile and can be changed (the
 * therapist profile keeps its own). The field labels are the registration
 * form's own, so the two read the same.
 */
export function BecomePractitionerForm({ fullName, email, phone, gender }: BecomePractitionerFormProps) {
  const t = useTranslations("becomePractitioner");
  const tForm = useTranslations("registerPractitioner");
  const tValidation = useTranslations("validation");
  const router = useRouter();
  const [serverError, setServerError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const [addresses, setAddresses] = useState<ClinicAddress[]>([{ city: "", street: "" }]);
  const [homeVisits, setHomeVisits] = useState(false);

  // Rebuilt when the language changes so messages follow the reader.
  const schema = useMemo(() => makePractitionerUpgradeSchema(tValidation), [tValidation]);
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<PractitionerUpgradeValues>({
    resolver: zodResolver(schema),
    defaultValues: { phone, gender, clinicAddresses: [], homeVisits: false },
  });

  // Same syncing as the registration form: a clinic row counts once it has a
  // city (#7), and Places coordinates travel with it (QA 2026-09-28 §4).
  useEffect(() => {
    const valid = addresses
      .filter((a) => a.city.trim())
      .map((a) => ({ city: a.city.trim(), street: a.street.trim(), lat: a.lat, lng: a.lng }));
    setValue("clinicAddresses", valid, { shouldValidate: valid.length > 0 || homeVisits });
  }, [addresses, homeVisits, setValue]);

  useEffect(() => {
    setValue("homeVisits", homeVisits);
  }, [homeVisits, setValue]);

  const updateAddress = (index: number, patch: Partial<ClinicAddress>) => {
    setAddresses((prev) => prev.map((a, i) => (i === index ? { ...a, ...patch } : a)));
  };
  const addClinic = () => setAddresses((prev) => [...prev, { city: "", street: "" }]);
  const removeClinic = (index: number) => setAddresses((prev) => prev.filter((_, i) => i !== index));
  // The same city can't be picked twice for one therapist.
  const citiesTakenBy = (currentIndex: number) =>
    addresses.filter((_, i) => i !== currentIndex).map((a) => a.city);

  const selectedGender = watch("gender");

  const onSubmit = async (values: PractitionerUpgradeValues) => {
    setIsLoading(true);
    setServerError("");
    const result = await becomePractitioner({
      phone: values.phone,
      gender: values.gender,
      clinicAddresses: values.clinicAddresses,
      homeVisits: values.homeVisits,
    });
    if (result.success) {
      trackEvent("sign_up", { method: "existing_account", role: "practitioner" });
      router.push(result.redirectTo ?? "/practitioner-onboarding");
      return;
    }
    setServerError(result.error ?? tForm("unexpectedError"));
    setIsLoading(false);
  };

  return (
    <AuthLayout progress={25}>
      <h1 className="text-[28px] font-semibold leading-tight text-foreground sm:text-[32px] md:text-[40px]">
        {t("title")}
      </h1>
      <p className="mt-2 text-[16px] font-light text-[#666] md:text-[18px]">{t("subtitle")}</p>

      {/* The account they continue with — read-only. */}
      <div className="mt-6 flex items-center gap-3 rounded-[12px] border border-border-input bg-white p-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <UserCheck className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] text-muted-foreground">{t("accountLabel")}</p>
          <p className="truncate text-[16px] font-medium text-foreground">{fullName}</p>
          {/* An address reads left-to-right; still aligned with the Hebrew around it. */}
          <p dir="ltr" className="break-all text-right text-[14px] text-[#666]">
            {email}
          </p>
        </div>
      </div>
      <p className="mt-3 text-[14px] font-light text-[#666]">{t("sameAccountNote")}</p>

      <form onSubmit={handleSubmit(onSubmit)} className="mt-6 flex flex-col gap-5">
        <FormField label={tForm("phone")} htmlFor="phone" error={errors.phone?.message} required>
          <Input
            id="phone"
            type="tel"
            placeholder={tForm("typeHerePlaceholder")}
            {...register("phone")}
            aria-invalid={!!errors.phone}
          />
        </FormField>

        <FormField label={tForm("gender")} htmlFor="gender" error={errors.gender?.message} required>
          <div className="flex gap-3">
            {GENDER_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setValue("gender", opt.value, { shouldValidate: true })}
                className={`min-w-0 flex-1 rounded-[10px] border px-4 py-3 text-[15px] transition-colors ${
                  selectedGender === opt.value
                    ? "border-primary bg-primary/5 font-medium text-primary"
                    : "border-border-input bg-white text-foreground hover:border-primary/40"
                }`}
              >
                {tForm(opt.labelKey)}
              </button>
            ))}
          </div>
        </FormField>

        <FormField
          label={tForm("clinicLocation")}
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
                    {tForm("clinicNumber", { number: index + 1 })}
                  </span>
                  {addresses.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeClinic(index)}
                      className="text-muted-foreground hover:text-destructive"
                      aria-label={tForm("removeClinic")}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
                <ClinicAddressField
                  value={addr}
                  onChange={(patch) => updateAddress(index, patch)}
                  fallbackCities={ISRAEL_CITIES}
                  excludeCities={citiesTakenBy(index)}
                  inputId={`clinic-${index}-city`}
                  cityPlaceholder={tForm("cityPlaceholder")}
                  streetPlaceholder={tForm("streetPlaceholder")}
                />
              </div>
            ))}

            <button
              type="button"
              onClick={addClinic}
              className="flex items-center justify-center gap-2 rounded-[10px] border border-dashed border-primary/40 bg-primary/5 px-4 py-3 text-[14px] font-medium text-primary transition-colors hover:bg-primary/10"
            >
              <Plus className="size-4" />
              {tForm("addAnotherClinic")}
            </button>

            <label className="flex cursor-pointer items-center gap-3 rounded-[10px] border border-border-input bg-white px-4 py-3 transition-colors hover:border-primary/40">
              <input
                type="checkbox"
                checked={homeVisits}
                onChange={(e) => setHomeVisits(e.target.checked)}
                className="size-4 shrink-0 accent-primary"
              />
              <span className="text-[14px] text-foreground">{tForm("homeVisits")}</span>
            </label>
          </div>
        </FormField>

        {serverError && (
          <p role="alert" className="text-[14px] text-destructive">
            {serverError}
          </p>
        )}

        <div className="mt-4 flex gap-3">
          <Button type="submit" className="min-w-0 flex-1" disabled={isLoading}>
            {isLoading ? <Spinner size="sm" className="border-white/30 border-t-white" /> : tForm("continue")}
          </Button>
          {/* Back to their patient home — /for-therapists would send a signed-in
              patient straight back here. */}
          <Button
            type="button"
            variant="secondary"
            className="bg-[#F4F7F7]"
            onClick={() => router.push("/home")}
          >
            {t("back")}
          </Button>
        </div>
      </form>
    </AuthLayout>
  );
}
