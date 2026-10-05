"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { subscribeToNewsletter } from "./newsletter-actions";
import { PAGE_CONTAINER, SECTION_Y } from "@/components/shared/page-container";

export function Newsletter() {
  const t = useTranslations("landing");
  const tPlus = useTranslations("contentPlus.newsletter");
  const tCommon = useTranslations("common");
  const [email, setEmail] = useState("");

  // Figma §6.9 — the address is stored and sent to the CRM (newsletter-actions.ts).
  const { mutate, isPending, isSuccess } = useMutation({
    mutationFn: async (address: string) => {
      const result = await subscribeToNewsletter(address);
      if (!result.success) throw new Error(result.error);
      return result;
    },
    onSuccess: () => setEmail(""),
    onError: (err) => toast.error(err instanceof Error && err.message ? err.message : tCommon("error")),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || isPending) return;
    mutate(email);
  };

  return (
    <section className="w-full bg-[#08190C]">
      <div className={`${PAGE_CONTAINER} ${SECTION_Y}`}>
        <div className="flex flex-col items-center text-center">
          <h2 className="text-[24px] md:text-[30px] font-semibold text-white">
            {t("newsletterTitle1")}{" "}
            <br />
            {t("newsletterTitle2")}
          </h2>
          <p className="mt-3 text-[14px] md:text-[16px] font-light text-white/60 max-w-[500px]">
            {t("newsletterSubtitle")}
          </p>

          {isSuccess ? (
            <p role="status" className="mt-6 md:mt-8 flex items-center gap-2 text-[16px] text-accent">
              <CheckCircle2 className="size-5 shrink-0" aria-hidden />
              {tPlus("success")}
            </p>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="mt-6 md:mt-8 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full sm:w-auto"
            >
              {/* Input first → right in RTL */}
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t("newsletterPlaceholder")}
                aria-label={tPlus("emailLabel")}
                autoComplete="email"
                maxLength={320}
                className="h-[48px] w-full sm:w-[340px] rounded-[10px] bg-white/10 border border-white/20 px-4 text-[14px] text-white placeholder:text-white/40 outline-none focus:border-accent/60 transition-colors"
                required
              />
              {/* Button second → left in RTL */}
              <button
                type="submit"
                disabled={isPending}
                className="inline-flex h-[48px] min-w-[140px] items-center justify-center rounded-[10px] bg-accent px-8 text-[15px] font-semibold text-foreground hover:bg-accent/90 transition-colors disabled:opacity-70"
              >
                {isPending ? <Spinner size="sm" /> : t("newsletterCta")}
              </button>
            </form>
          )}
          {/* Anti-spam law — what signing up agrees to, said before it happens. */}
          {!isSuccess && (
            <p className="mt-3 max-w-[520px] text-[12px] font-light text-white/50">{tPlus("consentNote")}</p>
          )}
        </div>
      </div>
    </section>
  );
}
