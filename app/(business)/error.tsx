"use client";

import { useTranslations } from "next-intl";
import { SegmentError } from "@/components/shared/segment-error";

/** SOW §15.6 — an error in the organisations area (B2B). */
export default function BusinessError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("contentPlus.errorPages");
  return <SegmentError error={error} reset={reset} homeHref="/business/dashboard" homeLabel={t("backToDashboard")} />;
}
