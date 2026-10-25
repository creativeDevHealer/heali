"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ListChecks, Sparkles, X } from "lucide-react";
import { useTranslations } from "next-intl";

/**
 * The Heali Assistant launcher — patient note P2.
 *
 * A sticky button on every screen so the questionnaire is reachable whenever
 * the patient wants it, not only during onboarding (P6). Tapping it opens the
 * two-path popup the note asks for: AI chat or the questionnaire, both ending
 * at ~4 matched therapists.
 *
 * Hidden on the assistant itself, and on the admin and business dashboards —
 * neither audience is looking for a therapist.
 */
const HIDDEN_PREFIXES = ["/questionnaire", "/admin", "/business", "/practitioner-onboarding"];

export function HealiAssistant() {
  const pathname = usePathname();
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const t = useTranslations("assistant");
  const tCommon = useTranslations("common");

  if (HIDDEN_PREFIXES.some((prefix) => pathname?.startsWith(prefix))) return null;

  const go = (mode: "ai" | "questions") => {
    setIsOpen(false);
    router.push(`/questionnaire?mode=${mode}`);
  };

  return (
    <>
      {/* Pinned to the visual right; the WhatsApp button holds the other side */}
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label={t("launcher")}
        className="fixed bottom-4 end-4 z-50 flex h-11 items-center gap-2 rounded-full bg-primary px-3.5 text-[15px] font-medium text-white shadow-lg transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 sm:h-14 sm:px-5 md:bottom-6 md:end-6"
      >
        <Sparkles className="size-5" />
        <span className="hidden sm:inline">{t("launcher")}</span>
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
          onClick={() => setIsOpen(false)}
          role="presentation"
        >
          <div
            className="w-full max-w-[440px] rounded-[16px] bg-white p-6"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={t("launcher")}
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[22px] font-semibold text-foreground">
                  {t("title")}
                </h2>
                <p className="mt-1 text-[15px] font-light text-[#666]">
                  {t("subtitle")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label={tCommon("close")}
                className="shrink-0 text-muted-foreground hover:text-foreground"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={() => go("ai")}
                className="flex items-start gap-3 rounded-[12px] border border-border-input p-4 text-right transition-colors hover:border-primary"
              >
                <Sparkles className="mt-0.5 size-5 shrink-0 text-primary" />
                <span>
                  <span className="block text-[16px] font-medium text-foreground">
                    {t("aiTitle")}
                  </span>
                  <span className="block text-[14px] text-muted-foreground">
                    {t("aiDesc")}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => go("questions")}
                className="flex items-start gap-3 rounded-[12px] border border-border-input p-4 text-right transition-colors hover:border-primary"
              >
                <ListChecks className="mt-0.5 size-5 shrink-0 text-primary" />
                <span>
                  <span className="block text-[16px] font-medium text-foreground">
                    {t("questionsTitle")}
                  </span>
                  <span className="block text-[14px] text-muted-foreground">
                    {t("questionsDesc")}
                  </span>
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
