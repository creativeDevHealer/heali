"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, useMemo } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { AuthLayout } from "@/components/shared/auth-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { makeLoginSchema, type LoginValues } from "@/lib/validations/auth";
import { trackEvent } from "@/lib/analytics/events";
import { rememberReturnPath } from "@/lib/auth/return-path";
import { resendEmailOtp, signIn, signInWithGoogle } from "../auth/actions";

function LoginInner() {
  const t = useTranslations("authPages");
  const tAuth = useTranslations("auth");
  const tCommon = useTranslations("common");
  const router = useRouter();
  // Lets a caller send the user somewhere specific after signing in — the org
  // login (B2B #14) uses it to reach the business dashboard instead of the
  // role default. Only same-origin paths are honoured.
  const searchParams = useSearchParams();
  const rawNext = searchParams.get("next");
  const nextPath = rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : null;
  // `?error=auth` — the return from Google didn't complete (see auth/callback).
  const [serverError, setServerError] = useState(() =>
    searchParams.get("error") === "auth" ? t("googleSignInError") : ""
  );
  const [isLoading, setIsLoading] = useState(false);

  const tValidation = useTranslations("validation");
  // Rebuilt when the language changes so messages follow the reader.
  const schema = useMemo(() => makeLoginSchema(tValidation), [tValidation]);
  const {
    register,
    handleSubmit,
    getValues,
    setError,
    formState: { errors },
  } = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: { rememberMe: true },
  });

  const onSubmit = async (values: LoginValues) => {
    setIsLoading(true);
    setServerError("");
    const result = await signIn(values.email, values.password, {
      remember: values.rememberMe,
      acceptedTerms: values.acceptTerms,
    });
    if (result.success && (nextPath || result.redirectTo)) {
      trackEvent("login", { method: "email" });
      const target = nextPath ?? result.redirectTo!;
      // A session-only login reloads, so the browser's Supabase client is
      // rebuilt under the new cookie rules rather than reusing one created
      // before sign-in (see lib/supabase/client.ts).
      if (values.rememberMe) router.push(target);
      else window.location.assign(target);
    } else if (!result.success && result.needsVerification) {
      // Never verified — usually because the first code email didn't arrive.
      // Send a fresh code and go straight to the code screen, rather than
      // leaving them at a login that can never succeed.
      const resent = await resendEmailOtp(values.email).catch(() => null);
      // `sent=0` — the code screen says the mail failed (client notes 2026-10-04).
      // A resend refused only because one just went out is not a failure.
      const failed = resent === null || resent.codeSent === false;
      const verify = `/verify-email?email=${encodeURIComponent(values.email)}${failed ? "&sent=0" : ""}`;
      router.push(nextPath ? `${verify}&next=${encodeURIComponent(nextPath)}` : verify);
    } else if (!result.success && result.error) {
      setServerError(result.error);
      setIsLoading(false);
    }
  };

  // The consent covers every way in, Google included.
  const handleGoogleSignIn = async () => {
    if (getValues("acceptTerms") !== true) {
      setError("acceptTerms", { message: tValidation("acceptTermsRequired") });
      return;
    }
    // Google returns to /auth/callback, not here, so a `?next=` (the checkout
    // gate's "log in") rides along in a cookie the callback reads.
    if (nextPath) rememberReturnPath(nextPath);
    // The action hands back Google's address and the browser goes there
    // itself — a redirect thrown from inside the action surfaced here as a
    // failure even when nothing was wrong.
    const result = await signInWithGoogle().catch(() => null);
    if (result?.url) window.location.assign(result.url);
    else setServerError(t("googleSignInError"));
  };

  return (
    <AuthLayout>
      {/* Tab switcher */}
      <div className="mb-8 flex rounded-[10px] bg-[#F7F7F7] p-1">
        <div className="flex-1 rounded-[8px] bg-accent py-2.5 text-center text-[16px] font-medium text-foreground">
          {tAuth("login")}
        </div>
        <Link
          href="/register"
          className="flex-1 rounded-[8px] py-2.5 text-center text-[16px] text-foreground transition-colors hover:bg-white/50"
        >
          {tAuth("register")}
        </Link>
      </div>

      {/* Title */}
      <h1 className="text-[40px] font-semibold leading-tight text-foreground">
        {t("loginTitle")}
      </h1>
      <p className="mt-2 text-[18px] font-light text-[#666]">
        {t("loginSubtitle")}
      </p>

      {/* Form */}
      <form onSubmit={handleSubmit(onSubmit)} className="mt-8 flex flex-col gap-5">
        <FormField label={t("emailLabel")} htmlFor="email" error={errors.email?.message}>
          <Input
            id="email"
            type="email"
            placeholder={t("emailPlaceholder")}
            {...register("email")}
            aria-invalid={!!errors.email}
          />
        </FormField>

        <FormField label={tAuth("password")} htmlFor="password" error={errors.password?.message}>
          <PasswordInput
            id="password"
            placeholder={t("passwordPlaceholder")}
            {...register("password")}
            aria-invalid={!!errors.password}
          />
        </FormField>

        {/* Remember me sits first in the DOM (visual right in RTL), the
            forgot-password link last (visual left). */}
        <div className="flex items-center justify-between gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-[15px] text-foreground">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-primary"
              {...register("rememberMe")}
            />
            {t("rememberMe")}
          </label>
          <Link
            href="/forgot-password"
            className="text-[16px] font-light text-[#666] hover:underline"
          >
            {tAuth("forgotPassword")}
          </Link>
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

        {serverError && (
          <p className="text-[14px] text-destructive">{serverError}</p>
        )}

        <Button type="submit" className="w-full" disabled={isLoading}>
          {isLoading ? <Spinner size="sm" className="border-white/30 border-t-white" /> : tAuth("login")}
        </Button>
      </form>

      {/* Divider */}
      <div className="my-6 flex items-center gap-4">
        <div className="h-px flex-1 bg-border-input" />
        <span className="text-[14px] text-muted-foreground">{tCommon("or")}</span>
        <div className="h-px flex-1 bg-border-input" />
      </div>

      {/* Social login. #10 removed the "Login with Email" button — email is
          already the default path via the form above, so it did nothing. */}
      <Button
        type="button"
        variant="outline"
        className="w-full border-border-input bg-[#F7F7F7] text-[14px] font-normal"
        onClick={handleGoogleSignIn}
      >
        {tAuth("googleSignIn")}
      </Button>
    </AuthLayout>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginInner />
    </Suspense>
  );
}
