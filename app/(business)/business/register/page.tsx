"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { AuthLayout } from "@/components/shared/auth-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { registerOrganization } from "../actions";

/**
 * The stored `value` stays Hebrew — it is what lands on `organizations.industry`
 * and what existing rows already hold — while `key` picks the label to display.
 */
const INDUSTRIES = [
  { value: "הייטק", key: "tech" },
  { value: "פיננסים", key: "finance" },
  { value: "בריאות", key: "healthcare" },
  { value: "חינוך", key: "education" },
  { value: "תעשייה", key: "manufacturing" },
  { value: "קמעונאות", key: "retail" },
  { value: "שירותים", key: "services" },
  { value: "אחר", key: "other" },
] as const;

function RegisterInner() {
  const t = useTranslations("business.register");
  const tAuth = useTranslations("authPages");
  const router = useRouter();
  const searchParams = useSearchParams();
  // #11 — a package chosen on the landing page rides through registration so
  // the wizard can open pre-selected.
  const pendingPackage = searchParams.get("package");

  const [legalName, setLegalName] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [tradeName, setTradeName] = useState("");
  const [industry, setIndustry] = useState("");
  const [employeeCount, setEmployeeCount] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError("");

    const result = await registerOrganization({
      legalName,
      companyId,
      tradeName,
      industry,
      employeeCount: employeeCount ? Number(employeeCount) : null,
      contactEmail,
    });

    setIsSaving(false);
    if (!result.success) {
      setError(result.error ?? tAuth("unexpectedError"));
      return;
    }
    // #16 — straight to the dashboard, unless a package was picked on the
    // landing page, in which case go to the wizard with it selected.
    router.push(
      pendingPackage ? `/business/send?package=${pendingPackage}` : "/business/dashboard"
    );
  };

  return (
    <AuthLayout progress={50}>
      <h1 className="text-[32px] md:text-[40px] font-semibold leading-tight text-foreground">
        {t("title")}
      </h1>
      <p className="mt-2 text-[16px] md:text-[18px] font-light text-[#666]">
        {t("subtitle")}
      </p>

      <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-5">
        <FormField label={t("legalNameLabel")} htmlFor="legalName" required>
          <Input
            id="legalName"
            value={legalName}
            onChange={(e) => setLegalName(e.target.value)}
            placeholder={tAuth("typeHerePlaceholder")}
          />
        </FormField>

        <FormField label={t("companyIdLabel")} htmlFor="companyId" required>
          <Input
            id="companyId"
            inputMode="numeric"
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value.replace(/\D/g, ""))}
            placeholder={t("companyIdPlaceholder")}
          />
        </FormField>

        <FormField label={t("tradeNameLabel")} htmlFor="tradeName">
          <Input
            id="tradeName"
            value={tradeName}
            onChange={(e) => setTradeName(e.target.value)}
            placeholder={t("tradeNamePlaceholder")}
          />
        </FormField>

        <FormField label={t("industryLabel")} htmlFor="industry">
          <select
            id="industry"
            value={industry}
            onChange={(e) => setIndustry(e.target.value)}
            className="h-12 w-full rounded-[10px] border border-border-input bg-white px-4 text-[16px]"
          >
            <option value="">{t("industryPlaceholder")}</option>
            {INDUSTRIES.map((item) => (
              <option key={item.key} value={item.value}>
                {t(`industries.${item.key}`)}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label={t("employeeCountLabel")} htmlFor="employeeCount">
          <Input
            id="employeeCount"
            inputMode="numeric"
            value={employeeCount}
            onChange={(e) => setEmployeeCount(e.target.value.replace(/\D/g, ""))}
            placeholder={t("employeeCountPlaceholder")}
          />
        </FormField>

        <FormField label={t("contactEmailLabel")} htmlFor="contactEmail" required>
          <Input
            id="contactEmail"
            type="email"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            placeholder="hr@company.co.il"
          />
        </FormField>

        {error && <p className="text-[14px] text-destructive">{error}</p>}

        <Button type="submit" className="w-full" disabled={isSaving}>
          {isSaving ? (
            <Spinner size="sm" className="border-white/30 border-t-white" />
          ) : (
            t("submit")
          )}
        </Button>
      </form>

      <p className="mt-6 text-center text-[15px] text-[#666]">
        {t.rich("haveAccount", {
          link: (chunks) => (
            <Link href="/business/login" className="text-primary underline-offset-4 hover:underline">
              {chunks}
            </Link>
          ),
        })}
      </p>
    </AuthLayout>
  );
}

export default function BusinessRegisterPage() {
  return (
    <Suspense fallback={null}>
      <RegisterInner />
    </Suspense>
  );
}
