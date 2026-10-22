"use client";

import { Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Wallet, ArrowLeft, X, Package, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import {
  fetchWalletData,
  requestRefund,
  type WalletCredit,
} from "./actions";
import { WalletPackages } from "./wallet-packages";
import { PackagePaymentResult } from "@/app/(public)/packages/payment-result";
import { NARROW_COLUMN, PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";

/** Every date in this page follows the active UI language, not the app default. */
function formatDate(iso: string, locale: string) {
  return new Date(iso).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function StatusBadge({ status }: { status: WalletCredit["status"] }) {
  const t = useTranslations("patient.wallet");
  // Only the colour lives here — the label is a key into the namespace.
  const config = {
    active: { labelKey: "creditActive", className: "bg-[#e0ffed] text-[#13D464]" },
    used: { labelKey: "creditUsed", className: "bg-[#f4f7f7] text-[#9F9F9F]" },
    refunded: { labelKey: "creditRefunded", className: "bg-[#f4f7f7] text-[#9F9F9F]" },
    expired: { labelKey: "creditExpired", className: "bg-[#f4f7f7] text-[#9F9F9F]" },
  }[status];
  return (
    <span
      className={`inline-flex items-center rounded-full px-3 py-1 text-[12px] font-medium ${config.className}`}
    >
      {t(config.labelKey)}
    </span>
  );
}

// Patient-side modal for submitting a cash-refund request on one specific
// active credit. Closes on success.
function RefundRequestModal({
  credit,
  onClose,
  onSubmitted,
}: {
  credit: WalletCredit;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const t = useTranslations("patient.wallet");
  const tCommon = useTranslations("common");
  const [reason, setReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async () => {
    setIsSubmitting(true);
    const result = await requestRefund(credit.id, reason);
    if (result.success) {
      toast.success(t("refundSubmitted"));
      onSubmitted();
    } else {
      toast.error(result.error ?? tCommon("error"));
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/40"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative w-full max-w-[480px] rounded-[16px] bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 className="text-[20px] font-semibold text-black mb-1">
              {t("refundTitle")}
            </h2>
            <p className="text-[14px] text-muted-foreground">
              {t("refundAmountLabel")} <strong>₪{credit.amount.toFixed(2)}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tCommon("close")}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>

        <p className="text-[14px] font-light text-[#666] mb-3">
          {t("refundNotice")}
        </p>

        <label className="block text-[14px] text-black mb-2">
          {t("refundReasonLabel")}
        </label>
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("refundReasonPlaceholder")}
          rows={4}
          className="w-full rounded-[10px] border border-border-input bg-white p-3 text-[14px] text-foreground placeholder:text-muted-foreground mb-4 resize-none"
        />

        <div className="flex gap-3">
          <Button
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="flex-1 bg-accent text-black hover:bg-accent/90"
          >
            {isSubmitting ? <Spinner size="sm" /> : t("submitRefundRequest")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={isSubmitting}
            className="bg-[#f4f7f7]"
          >
            {tCommon("cancel")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Client notes 2026-10-04 (part 3) — "my packages" moved here from /packages,
 * so a package bought on CardCom's page lands here (?payment=,
 * lib/payments/package-payments.ts) and its outcome is shown here. Kept beside
 * the content rather than in it, so it mounts once whatever state the wallet
 * is in.
 */
export default function WalletPage() {
  return (
    <>
      <Suspense fallback={null}>
        <PackagePaymentResult />
      </Suspense>
      <WalletContent />
    </>
  );
}

function WalletContent() {
  const t = useTranslations("patient.wallet");
  const tPlus = useTranslations("bookingPlus");
  const tPackages = useTranslations("packages");
  const locale = useLocale();
  const [refundCredit, setRefundCredit] = useState<WalletCredit | null>(null);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["wallet"],
    queryFn: fetchWalletData,
  });

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">
          {t("retry")}
        </Button>
      </div>
    );
  }

  const hasHistory = data.packageLedger.length > 0 || data.credits.length > 0;

  return (
    <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
      <div className={NARROW_COLUMN}>
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">
        {t("title")}
      </h1>
      <p className="text-[15px] text-muted-foreground mb-6">
        {t("subtitle")}
      </p>

      {/* Client request, 2026-09 — the balance, not a text breakdown. The
          treatments balance is the headline; the green credit box appears only
          when a cancellation or refund actually left credit. The two stay
          separate (#55): credit is spendable anywhere, sessions only within
          their package. */}
      <div className="grid gap-4 mb-8 sm:grid-cols-2">
        <div className="rounded-[20px] bg-gradient-to-br from-[#21544E] to-[#2d7a6f] text-white p-6 md:p-8 shadow-lg">
          <div className="flex items-center gap-3 mb-3">
            <Package className="size-5" aria-hidden="true" />
            <span className="text-[14px] font-light text-white/80">
              {t("treatmentsBalance")}
            </span>
          </div>
          <p className="text-[40px] md:text-[48px] font-bold tracking-tight leading-none tabular-nums">
            {data.treatmentsBalance}
          </p>
          {data.treatmentsBalance > 0 ? (
            <Link
              href="/discovery"
              className="mt-5 inline-flex items-center gap-2 rounded-[10px] bg-white/15 hover:bg-white/25 transition-colors px-4 py-2 text-[14px] font-medium"
            >
              {t("bookFromPackage")}
              <ArrowLeft className="size-4 ltr:rotate-180" aria-hidden="true" />
            </Link>
          ) : (
            <>
              <p className="text-[13px] font-light text-white/70 mt-3">{t("emptyTreatmentsHint")}</p>
              {/* What the old "my packages" tab offered when it was empty. */}
              <Link
                href="/packages"
                className="mt-5 inline-flex items-center gap-2 rounded-[10px] bg-white/15 hover:bg-white/25 transition-colors px-4 py-2 text-[14px] font-medium"
              >
                {tPackages("browse")}
                <ArrowLeft className="size-4 ltr:rotate-180" aria-hidden="true" />
              </Link>
            </>
          )}
        </div>

        {data.activeBalance > 0 && (
          <div className="rounded-[20px] border border-[#7DE4A8] bg-[#e0ffed] p-6 md:p-8">
            <div className="flex items-center gap-3 mb-3">
              <Wallet className="size-5 text-[#0d8a27]" aria-hidden="true" />
              <span className="text-[14px] font-medium text-[#0d8a27]">
                {t("availableBalance")}
              </span>
            </div>
            <p className="text-[40px] md:text-[48px] font-bold tracking-tight leading-none tabular-nums text-[#0d8a27]">
              ₪{data.activeBalance.toFixed(2)}
            </p>
            {/* QA 2026-09-28 — how credit is used at checkout, and why a
                package-covered session leaves it untouched. */}
            <p className="mt-3 text-[13px] text-[#0d8a27]/80">{tPlus("walletCreditHint")}</p>
            <Link
              href="/discovery"
              className="mt-5 inline-flex items-center gap-2 rounded-[10px] bg-white px-4 py-2 text-[14px] font-medium text-[#0d8a27] hover:bg-white/80 transition-colors"
            >
              {t("bookWithCredit")}
              <ArrowLeft className="size-4 ltr:rotate-180" aria-hidden="true" />
            </Link>
          </div>
        )}
      </div>

      {/* 2026-10 — each package with what can be done with it: share it with
          family (Terms §8.5), convert it (client notes 2026-09-28 §3), or ask
          to cancel it (Terms §9). Also packages shared with this patient. */}
      <WalletPackages />

      {/* The line-by-line history (#56) is still here, folded away: it's where
          a refund is requested, but it's no longer the first thing shown. */}
      {hasHistory && (
        <details className="group rounded-[16px] border border-border bg-white">
          <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-[16px] font-medium text-black">
            {t("showHistory")}
            <ChevronDown className="size-5 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>

          <div className="border-t border-border px-5 py-5">
            {data.packageLedger.length > 0 && (
              <section className="mb-8">
                <h2 className="text-[18px] font-semibold text-black mb-4">{t("packageHistory")}</h2>
                <div className="flex flex-col gap-3">
                  {data.packageLedger.map((e) => (
                    <div
                      key={e.id}
                      className="rounded-[12px] border border-border bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-[15px] font-medium text-black truncate">{e.actionLabel}</p>
                        <p className="text-[13px] text-[#9F9F9F]">
                          {e.packageName ? `${e.packageName} · ` : ""}
                          {formatDate(e.createdAt, locale)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 text-[18px] font-semibold tabular-nums ${
                          e.direction === "out" ? "text-[#9F9F9F]" : "text-[#13D464]"
                        }`}
                      >
                        {e.direction === "out" ? "−" : "+"}
                        {t("sessionsCount", { count: e.sessions })}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {data.credits.length > 0 && (
              <section>
                <h2 className="text-[18px] font-semibold text-black mb-4">{t("moneyHistory")}</h2>
                <div className="flex flex-col gap-3">
                  {data.credits.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-[12px] border border-border bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      {/* #56 — each row reads as date · action · amount */}
                      <div className="min-w-0">
                        <p className="text-[15px] font-medium text-black truncate">
                          {c.sourceLabel}
                        </p>
                        <p className="text-[13px] text-[#9F9F9F]">
                          {formatDate(c.createdAt, locale)}
                        </p>
                        {/* Client notes 2026-10-20 — a business benefit's two-year date. */}
                        {c.expiresAt && c.status === "active" && (
                          <p className="text-[13px] text-[#9A6700]">
                            {t("creditValidUntil", { date: formatDate(c.expiresAt, locale) })}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-3 shrink-0 sm:flex-row-reverse">
                        <span
                          className={`text-[18px] font-semibold ${
                            c.direction === "out"
                              ? "text-[#9F9F9F]"
                              : c.status === "active"
                                ? "text-[#13D464]"
                                : "text-[#9F9F9F]"
                          }`}
                        >
                          {c.direction === "out" ? "−" : "+"}₪{c.amount.toFixed(2)}
                        </span>
                        {c.status === "active" && c.hasPendingRefundRequest ? (
                          <span className="inline-flex items-center rounded-full bg-[#FFF4D6] text-[#9A6700] px-3 py-1 text-[12px] font-medium">
                            {t("refundPending")}
                          </span>
                        ) : (
                          <StatusBadge status={c.status} />
                        )}
                        {c.status === "active" && !c.hasPendingRefundRequest && (
                          <button
                            type="button"
                            onClick={() => setRefundCredit(c)}
                            className="text-[13px] text-primary underline hover:text-primary/80 transition-colors whitespace-nowrap"
                          >
                            {t("requestRefund")}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </details>
      )}

      {refundCredit && (
        <RefundRequestModal
          credit={refundCredit}
          onClose={() => setRefundCredit(null)}
          onSubmitted={() => {
            setRefundCredit(null);
            void refetch();
          }}
        />
      )}
      </div>
    </div>
  );
}
