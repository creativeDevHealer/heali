"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Building2 } from "lucide-react";
import { AuthLayout } from "@/components/shared/auth-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { fetchBusinessRegistrationState, registerOrganization } from "../actions";
import { B2B_EVENTS, trackEvent } from "@/lib/analytics/events";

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

/**
 * Organisation sign-up — B2B notes #14–#16.
 *
 * Filling in the form is the registration (client request, 2026-09): a visitor
 * who isn't signed in also gives a name and password, and the account and the
 * organisation are created together. Someone whose account already owns an
 * organisation is pointed at its dashboard instead of meeting an error.
 */
function RegisterInner() {
  const t = useTranslations("business.register");
  const tAuth = useTranslations("authPages");
  const router = useRouter();
  const searchParams = useSearchParams();
  // #11 — a package chosen on the landing page rides through registration so
  // the wizard can open pre-selected.
  const pendingPackage = searchParams.get("package");
  // Client notes, 2026-09-17 — a new organisation starts on employee
  // management (its list comes first); a package chosen on the landing page
  // rides along so the "send a gift" step there opens with it selected.
  const destination = `/business/dashboard/employees${
    pendingPackage ? `?package=${encodeURIComponent(pendingPackage)}` : ""
  }`;

  const { data: state, isLoading } = useQuery({
    queryKey: ["business-registration-state"],
    queryFn: () => fetchBusinessRegistrationState(),
  });

  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [legalName, setLegalName] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [tradeName, setTradeName] = useState("");
  const [industry, setIndustry] = useState("");
  const [employeeCount, setEmployeeCount] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [error, setError] = useState("");
  const [canLogIn, setCanLogIn] = useState(false);

  const { mutate: submit, isPending: isSaving } = useMutation({
    mutationFn: () =>
      registerOrganization(
        {
          legalName,
          companyId,
          tradeName,
          industry,
          employeeCount: employeeCount ? Number(employeeCount) : null,
          contactEmail,
        },
        state?.signedIn ? undefined : { fullName, password, acceptedTerms }
      ),
    onSuccess: (result) => {
      if (!result.success) {
        setError(result.error ?? tAuth("unexpectedError"));
        setCanLogIn(result.canLogIn ?? false);
        return;
      }
      trackEvent("sign_up", { method: "email", role: "organization" });
      // An organisation registering is a B2B lead as well as a sign-up.
      trackEvent("generate_lead", { lead_source: "business_register" });
      // Client notes 2026-10-19 — its own step in the B2B funnel.
      trackEvent(B2B_EVENTS.orgRegistered, {
        account: state?.signedIn ? "existing" : "new",
        employee_count: employeeCount ? Number(employeeCount) : undefined,
      });
      // A new account confirms its address first; the code screen then
      // continues straight to the organisation.
      if (result.needsVerification) {
        router.push(
          `/verify-email?email=${encodeURIComponent(contactEmail.trim())}&next=${encodeURIComponent(destination)}${
            result.codeSent === false ? "&sent=0" : ""
          }`
        );
        return;
      }
      // #16 — straight to the dashboard, unless a package was picked on the
      // landing page, in which case go to the wizard with it selected.
      router.push(destination);
    },
    onError: () => setError(tAuth("unexpectedError")),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setCanLogIn(false);
    submit();
  };

  if (isLoading || !state) {
    return (
      <AuthLayout progress={50}>
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      </AuthLayout>
    );
  }

  if (state.orgName) {
    return (
      <AuthLayout progress={100}>
        <div className="flex flex-col items-center text-center">
          <div className="mb-6 flex size-20 items-center justify-center rounded-full bg-accent/20">
            <Building2 className="size-10 text-primary" />
          </div>
          <h1 className="text-[32px] md:text-[36px] font-semibold leading-tight text-foreground">
            {t("alreadyHaveOrgTitle")}
          </h1>
          <p className="mt-3 text-[16px] md:text-[18px] font-light text-[#666]">
            {t("alreadyHaveOrgBody", { name: state.orgName })}
          </p>
          <Button className="mt-8 w-full max-w-[360px]" onClick={() => router.push(destination)}>
            {t("toDashboard")}
          </Button>
        </div>
      </AuthLayout>
    );
  }

  const loginHref = `/login?next=${encodeURIComponent(
    `/business/register${pendingPackage ? `?package=${pendingPackage}` : ""}`
  )}`;

  return (
    <AuthLayout progress={50}>
      <h1 className="text-[32px] md:text-[40px] font-semibold leading-tight text-foreground">
        {t("title")}
      </h1>
      <p className="mt-2 text-[16px] md:text-[18px] font-light text-[#666]">
        {t("subtitle")}
      </p>

      <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-5">
        {state.signedIn ? (
          <p className="rounded-[10px] bg-[#f4f7f7] px-4 py-3 text-[15px] text-foreground">
            {t("signedInAs", { email: state.email ?? "" })}
          </p>
        ) : (
          /* No session — the owner's login is created with the organisation. */
          <div className="flex flex-col gap-5 rounded-[12px] border border-border-input bg-white p-4">
            <div>
              <h2 className="text-[18px] font-medium text-foreground">{t("accountSection")}</h2>
              <p className="mt-1 text-[14px] text-muted-foreground">{t("accountHint")}</p>
            </div>
            <FormField label={t("fullNameLabel")} htmlFor="ownerName" required>
              <Input
                id="ownerName"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                autoComplete="name"
                placeholder={tAuth("typeHerePlaceholder")}
              />
            </FormField>
            <FormField label={t("loginEmailLabel")} htmlFor="contactEmail" required>
              <Input
                id="contactEmail"
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                autoComplete="email"
                placeholder="hr@company.co.il"
              />
            </FormField>
            <FormField label={t("passwordLabel")} htmlFor="ownerPassword" required>
              <PasswordInput
                id="ownerPassword"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                placeholder={tAuth("typeHerePlaceholder")}
              />
            </FormField>
            <label className="flex items-start gap-3 text-[15px] text-foreground">
              <input
                type="checkbox"
                checked={acceptedTerms}
                onChange={(e) => setAcceptedTerms(e.target.checked)}
                className="mt-1 size-4 shrink-0 accent-primary"
              />
              <span>
                {tAuth.rich("termsConsentLinks", {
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
          </div>
        )}

        <h2 className="text-[18px] font-medium text-foreground">{t("companySection")}</h2>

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

        {/* A signed-in owner already has a login; this is only where HR mail goes. */}
        {state.signedIn && (
          <FormField label={t("contactEmailLabel")} htmlFor="contactEmail" required>
            <Input
              id="contactEmail"
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="hr@company.co.il"
            />
          </FormField>
        )}

        {error && (
          <div className="flex flex-col gap-2">
            <p className="text-[14px] text-destructive">{error}</p>
            {canLogIn && (
              <Link href={loginHref} className="text-[15px] font-medium text-primary underline-offset-4 hover:underline">
                {t("loginInstead")}
              </Link>
            )}
          </div>
        )}

        <Button type="submit" className="w-full" disabled={isSaving}>
          {isSaving ? (
            <Spinner size="sm" className="border-white/30 border-t-white" />
          ) : (
            t("submit")
          )}
        </Button>
      </form>

      {!state.signedIn && (
        <p className="mt-6 text-center text-[15px] text-[#666]">
          {t.rich("haveAccount", {
            link: (chunks) => (
              <Link href={loginHref} className="text-primary underline-offset-4 hover:underline">
                {chunks}
              </Link>
            ),
          })}
        </p>
      )}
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
