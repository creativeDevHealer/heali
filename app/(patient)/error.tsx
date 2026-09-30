"use client";

import { useTranslations } from "next-intl";
import { SegmentError } from "@/components/shared/segment-error";

/** SOW §15.6 — an error in the patient area keeps the patient header. */
export default function PatientError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("errors");
  return <SegmentError error={error} reset={reset} homeHref="/home" homeLabel={t("backHome")} />;
}
