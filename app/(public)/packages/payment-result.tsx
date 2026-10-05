"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { GA_CURRENCY, trackEvent } from "@/lib/analytics/events";

/**
 * The outcome of a package or gift purchase paid on CardCom's page, which
 * sends the buyer back with `?payment=` (lib/payments/package-payments.ts) —
 * to the wallet for a package of their own (client notes 2026-10-04, part 3:
 * "my packages" lives there now), to /packages for a gift or a failure. Both
 * pages mount this. Shown once, then dropped from the URL so a refresh doesn't
 * repeat it.
 */
export function PackagePaymentResult() {
  const params = useSearchParams();
  const t = useTranslations("packages");
  const tPlus = useTranslations("packagesPlus");
  const payment = params.get("payment");

  useEffect(() => {
    if (!payment) return;
    const value = Number(params.get("value"));
    if (payment === "ok" || payment === "gift_ok") {
      // The purchase is only real once CardCom confirmed it, so this is where
      // it is reported rather than when the dialog opened the payment page.
      trackEvent("purchase", {
        currency: GA_CURRENCY,
        ...(Number.isFinite(value) && value > 0 ? { value } : {}),
        ...(payment === "gift_ok" ? { item_category: "gift" } : {}),
      });
      toast.success(payment === "ok" ? t("addedToWallet") : t("giftSent"));
    } else if (payment === "failed") {
      toast.error(tPlus("paymentFailed"));
    }

    const url = new URL(window.location.href);
    url.searchParams.delete("payment");
    url.searchParams.delete("value");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, [payment, params, t, tPlus]);

  return null;
}
