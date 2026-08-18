"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("errors");

  return (
    // No `dir` here — the root <html> already carries the viewer's direction,
    // and pinning rtl would flip the English error page.
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="text-center max-w-[400px]">
        <h1 className="text-[24px] font-bold text-black mb-2">{t("errorTitle")}</h1>
        <p className="text-[16px] text-muted-foreground mb-6">
          {t("somethingWentWrong")}
        </p>
        <Button onClick={reset} className="bg-accent text-black">
          {t("tryAgain")}
        </Button>
      </div>
    </div>
  );
}
