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
import { signIn, signInWithGoogle } from "../auth/actions";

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
  const [serverError, setServerError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const tValidation = useTranslations("validation");
  // Rebuilt when the language changes so messages follow the reader.
  const schema = useMemo(() => makeLoginSchema(tValidation), [tValidation]);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginValues>({
    resolver: zodResolver(schema),
  });

  const onSubmit = async (values: LoginValues) => {
    setIsLoading(true);
    setServerError("");
    const result = await signIn(values.email, values.password);
    if (result.success && (nextPath || result.redirectTo)) {
      router.push(nextPath ?? result.redirectTo!);
    } else if (!result.success && result.error) {
      setServerError(result.error);
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch {
      setServerError(t("googleSignInError"));
    }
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

        <Link
          href="/forgot-password"
          className="self-start text-[16px] font-light text-[#666] hover:underline"
        >
          {tAuth("forgotPassword")}
        </Link>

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

      {/* Legal text */}
      <p className="mt-8 text-center text-[14px] text-[#666]/40">
        {t.rich("legalConsent", {
          terms: (chunks) => (
            <Link href="/terms" className="font-bold underline">
              {chunks}
            </Link>
          ),
        })}
      </p>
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
