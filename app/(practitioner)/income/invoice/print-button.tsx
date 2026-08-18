"use client";

import { useTranslations } from "next-intl";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Hidden when printing, so it never lands in the saved PDF. */
export function PrintButton() {
  const t = useTranslations("practitioner.income.invoice");
  return (
    <div className="mb-4 flex justify-start">
      <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => window.print()}>
        <Printer className="size-4" />
        {t("print")}
      </Button>
    </div>
  );
}
