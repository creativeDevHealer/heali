"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export default function AdminError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  const t = useTranslations("admin.errorPage");
  const tCommon = useTranslations("common");

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <div className="text-center">
        <h2 className="text-[20px] font-bold text-black mb-2">{tCommon("error")}</h2>
        <p className="text-muted-foreground mb-4">{t("description")}</p>
        <Button onClick={reset} className="bg-accent text-black">{t("retry")}</Button>
      </div>
    </div>
  );
}
