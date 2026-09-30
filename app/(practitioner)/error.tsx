"use client";

import { useTranslations } from "next-intl";
import { SegmentError } from "@/components/shared/segment-error";

/** SOW §15.6 — an error in the therapist area keeps the therapist header. */
export default function PractitionerError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("contentPlus.errorPages");
  return <SegmentError error={error} reset={reset} homeHref="/dashboard" homeLabel={t("backToDashboard")} />;
}
