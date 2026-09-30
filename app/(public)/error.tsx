"use client";

import { useTranslations } from "next-intl";
import { SegmentError } from "@/components/shared/segment-error";

/** SOW §15.6 — an error on a public page keeps the site header and footer. */
export default function PublicError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("errors");
  return <SegmentError error={error} reset={reset} homeHref="/" homeLabel={t("backHome")} />;
}
