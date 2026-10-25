"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { LogIn, UserPlus } from "lucide-react";
import { AuthLayout } from "@/components/shared/auth-layout";

/**
 * Therapist entry gate — patient notes #69 (and therapist notes #3).
 *
 * Reached from the "הצטרף/התחבר כמטפל" text link in the public nav. It keeps
 * the therapist path separate from the patient path, which is what let note #11
 * delete the old /register role-chooser: patients now go straight to
 * registration and therapists arrive here instead.
 *
 * Login lands on the shared /login screen; joining goes to the dedicated
 * practitioner registration form. A signed-in patient never sees this — the
 * page sends them to join with their own account (client notes 2026-10-25).
 */
export function ForTherapistsGate() {
  const router = useRouter();
  const t = useTranslations("contentPages.forTherapists");

  const OPTIONS = [
    {
      key: "register",
      href: "/register/practitioner",
      Icon: UserPlus,
      title: t("registerTitle"),
      description: t("registerDescription"),
      accent: "#AD7FFF",
    },
    {
      key: "login",
      href: "/login",
      Icon: LogIn,
      title: t("loginTitle"),
      description: t("loginDescription"),
      accent: "#21544E",
    },
  ] as const;

  return (
    <AuthLayout progress={0}>
      <h1 className="text-[32px] md:text-[40px] font-semibold leading-tight text-foreground">
        {t("title")}
      </h1>
      <p className="mt-2 text-[16px] md:text-[18px] font-light text-[#666]">
        {t("subtitle")}
      </p>

      <div className="mt-8 flex flex-col gap-4">
        {OPTIONS.map(({ key, href, Icon, title, description, accent }) => (
          <button
            key={key}
            type="button"
            onClick={() => router.push(href)}
            className="flex items-center gap-4 rounded-[16px] border-2 border-transparent p-6 text-right shadow-[0px_4px_24px_rgba(0,0,0,0.08)] transition-all hover:border-accent"
          >
            <div
              className="flex size-16 shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: `${accent}1A` }}
            >
              <Icon className="size-7" style={{ color: accent }} />
            </div>
            <div>
              <p className="text-[20px] font-medium text-foreground">{title}</p>
              <p className="mt-1 text-[16px] font-light text-[#666]">{description}</p>
            </div>
          </button>
        ))}
      </div>
    </AuthLayout>
  );
}
