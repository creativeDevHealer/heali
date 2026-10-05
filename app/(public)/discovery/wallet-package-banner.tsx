"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Package, X } from "lucide-react";
import { fetchWalletPackageSummary } from "./wallet-package-actions";

/**
 * Says what the list is filtered by when a patient came from "מימוש טיפול" on
 * one of their packages (client notes 2026-10-04), with the way back to every
 * therapist. Without it the shorter list would read as "the site has few
 * therapists".
 */
export function WalletPackageBanner({
  patientPackageId,
  onClear,
}: {
  patientPackageId: string;
  onClear: () => void;
}) {
  const t = useTranslations("accountFix");
  const locale = useLocale();
  const { data, isLoading } = useQuery({
    queryKey: ["wallet-package-summary", patientPackageId, locale],
    queryFn: () => fetchWalletPackageSummary(patientPackageId),
    staleTime: 60 * 1000,
  });

  if (isLoading) return null;

  return (
    <div className="mb-6 flex flex-col gap-3 rounded-[12px] border border-accent bg-accent/10 p-4 sm:flex-row sm:items-center sm:justify-between">
      {/* Icon and text first in the DOM — the visual right in RTL. */}
      <div className="flex min-w-0 items-start gap-3">
        <Package className="mt-0.5 size-5 shrink-0 text-primary" />
        {data ? (
          <div className="min-w-0">
            <p className="text-[15px] font-medium text-foreground">
              {t("redeemBannerTitle", { name: data.name })}
            </p>
            <p className="text-[14px] text-muted-foreground">
              {t("redeemBannerDetails", {
                coverage: data.coverage,
                count: data.remainingSessions,
              })}
            </p>
          </div>
        ) : (
          <p className="text-[15px] text-foreground">{t("redeemBannerUnavailable")}</p>
        )}
      </div>
      <button
        type="button"
        onClick={onClear}
        className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-[10px] bg-white px-3 py-2 text-[14px] font-medium text-primary transition-colors hover:bg-[#f4f7f7] sm:self-auto"
      >
        <X className="size-4" />
        {t("redeemBannerShowAll")}
      </button>
    </div>
  );
}
