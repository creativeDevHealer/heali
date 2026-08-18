"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

interface SpinnerProps {
  className?: string;
  size?: "sm" | "default" | "lg";
}

const sizeMap = {
  sm: "size-4 border-2",
  default: "size-6 border-2",
  lg: "size-10 border-3",
};

export function Spinner({ className, size = "default" }: SpinnerProps) {
  // Reading the label needs the client provider, so this leaf is a Client
  // Component. The two server `loading.tsx` files that render it sit inside the
  // NextIntlClientProvider from the root layout, so nothing else has to change.
  const t = useTranslations("sharedUi");

  return (
    <div
      className={cn(
        "animate-spin rounded-full border-primary/30 border-t-primary",
        sizeMap[size],
        className
      )}
      role="status"
      aria-label={t("loading")}
    >
      <span className="sr-only">{t("loading")}</span>
    </div>
  );
}
