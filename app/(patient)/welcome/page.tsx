"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Heart, Package, Sparkles } from "lucide-react";
import { AuthLayout } from "@/components/shared/auth-layout";
import { completeOnboarding } from "@/app/(public)/questionnaire/actions";

/**
 * Post-verification landing — patient notes #14.
 *
 * This is the last page of the registration flow. Everything that used to sit
 * between here and the app (personal details #13, photo upload #13, confirm
 * details #15, "how it works" #14) is gone; registration now collects all of it
 * up front, so a verified patient only has to pick what they want to do first.
 *
 * "Find the right therapy" should ultimately open the Heali Assistant popup
 * (#2 / #7). Until that's built it goes straight to the questionnaire, which is
 * the same destination the assistant's second path leads to.
 */
export default function WelcomePage() {
  const router = useRouter();
  const t = useTranslations("patient.welcome");

  // Reaching this screen IS the end of registration. Accounts created before
  // the OAuth fix still carry onboarding_completed = false, and middleware
  // sent them back here on every visit; seeing it once now clears the flag.
  useEffect(() => {
    void completeOnboarding().catch(() => {});
  }, []);

  const CHOICES = [
    {
      key: "packages",
      href: "/packages",
      Icon: Package,
      title: t("packagesTitle"),
      description: t("packagesDescription"),
    },
    {
      key: "questionnaire",
      href: "/questionnaire",
      Icon: Sparkles,
      title: t("questionnaireTitle"),
      description: t("questionnaireDescription"),
    },
  ] as const;

  return (
    <AuthLayout progress={100}>
      <div className="flex flex-col items-center text-center">
        <div className="mb-6 flex size-20 items-center justify-center rounded-full bg-accent/20">
          <Heart className="size-10 text-primary" />
        </div>

        <h1 className="text-[32px] md:text-[40px] font-semibold leading-tight text-foreground">
          {t("title")}
        </h1>
        <p className="mt-3 text-[16px] md:text-[18px] font-light text-[#666]">
          {t("subtitle")}
        </p>
      </div>

      <div className="mt-8 flex flex-col gap-4">
        {CHOICES.map(({ key, href, Icon, title, description }) => (
          <button
            key={key}
            type="button"
            onClick={() => router.push(href)}
            className="flex items-center gap-4 rounded-[16px] border-2 border-transparent p-6 text-start shadow-[0px_4px_24px_rgba(0,0,0,0.08)] transition-all hover:border-accent"
          >
            <div className="flex size-16 shrink-0 items-center justify-center rounded-full bg-accent/20">
              <Icon className="size-7 text-primary" />
            </div>
            <div>
              <p className="text-[20px] font-medium text-foreground">{title}</p>
              <p className="mt-1 text-[16px] font-light text-[#666]">{description}</p>
            </div>
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => router.push("/home")}
        className="mt-6 w-full text-center text-[15px] text-[#666] underline-offset-4 hover:underline"
      >
        {t("later")}
      </button>
    </AuthLayout>
  );
}
