"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { saveOnboardingBankDetails, type OnboardingBankDetails } from "../actions";

const EMPTY: OnboardingBankDetails = {
  bankName: "",
  bankAccountNumber: "",
  bankBranchNumber: "",
  bankNumber: "",
  vatStatus: "",
  businessNumber: "",
};

export function StepBank({ initialValues, onNext, onBack }: {
  initialValues: OnboardingBankDetails | null;
  onNext: (values: OnboardingBankDetails) => void;
  onBack: () => void;
}) {
  const t = useTranslations("onboarding.practitioner");
  const tProfile = useTranslations("practitioner.profile");
  const tPlus = useTranslations("practitionerPlus.onboarding");
  const [values, setValues] = useState<OnboardingBankDetails>(initialValues ?? EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const set = (key: keyof OnboardingBankDetails, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setError("");
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    const result = await saveOnboardingBankDetails(values);
    setSaving(false);
    if (result.success) onNext(values);
    else setError(result.error ?? tPlus("bankDetailsRequired"));
  };

  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-5">
      <h1 className="text-[30px] font-semibold leading-tight text-foreground sm:text-[36px]">{tProfile("bankAccountDetails")}</h1>
      <p className="text-[15px] text-muted-foreground">{tProfile("bankDetailsNote")}</p>
      <FormField label={tProfile("bankName")} htmlFor="onboarding-bank-name" required>
        <Input id="onboarding-bank-name" autoComplete="organization" value={values.bankName} onChange={(e) => set("bankName", e.target.value)} required maxLength={100} />
      </FormField>
      <FormField label={tProfile("bankAccountNumber")} htmlFor="onboarding-bank-account" required>
        <Input id="onboarding-bank-account" inputMode="numeric" value={values.bankAccountNumber} onChange={(e) => set("bankAccountNumber", e.target.value.replace(/\D/g, ""))} required pattern="[0-9]{4,20}" />
      </FormField>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label={tProfile("branchNumber")} htmlFor="onboarding-branch" required>
          <Input id="onboarding-branch" inputMode="numeric" value={values.bankBranchNumber} onChange={(e) => set("bankBranchNumber", e.target.value.replace(/\D/g, ""))} required pattern="[0-9]{1,5}" />
        </FormField>
        <FormField label={tProfile("bankNumber")} htmlFor="onboarding-bank-number" required>
          <Input id="onboarding-bank-number" inputMode="numeric" value={values.bankNumber} onChange={(e) => set("bankNumber", e.target.value.replace(/\D/g, ""))} required pattern="[0-9]{1,3}" />
        </FormField>
      </div>
      <FormField label={tProfile("vatStatus")} htmlFor="onboarding-vat" required>
        <select id="onboarding-vat" value={values.vatStatus} onChange={(e) => set("vatStatus", e.target.value)} required className="h-12 w-full rounded-[8px] border border-border-input bg-white px-3 text-[15px]">
          <option value="">{tProfile("selectPlaceholder")}</option>
          <option value="exempt">{tProfile("vatExempt")}</option>
          <option value="registered">{tProfile("vatRegistered")}</option>
          <option value="company">{tProfile("vatCompany")}</option>
        </select>
      </FormField>
      <FormField label={tProfile("businessNumber")} htmlFor="onboarding-business-number" required>
        <Input id="onboarding-business-number" inputMode="numeric" value={values.businessNumber} onChange={(e) => set("businessNumber", e.target.value.replace(/\D/g, ""))} required pattern="[0-9]{8,9}" />
      </FormField>
      {error && <p role="alert" className="text-[14px] text-destructive">{error}</p>}
      <div className="mt-3 flex gap-3">
        <Button type="submit" className="flex-1" disabled={saving}>{saving ? <Spinner size="sm" /> : t("continue")}</Button>
        <Button type="button" variant="secondary" onClick={onBack}>{t("back")}</Button>
      </div>
    </form>
  );
}
