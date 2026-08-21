"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Wallet, ArrowLeft, X, Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import {
  fetchWalletData,
  requestRefund,
  type WalletCredit,
} from "./actions";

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
            <X className="size-5" />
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

export default function WalletPage() {
  const t = useTranslations("patient.wallet");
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

  return (
    <div className="mx-auto max-w-[800px] px-4 md:px-[50px] py-6 md:py-10">
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">
        {t("title")}
      </h1>
      <p className="text-[15px] text-muted-foreground mb-6">
        {t("subtitle")}
      </p>

      {/* #55 — two balances, side by side and never merged: money spendable
          anywhere, and treatments redeemable only within their package. */}
      <div className="grid gap-4 mb-8 lg:grid-cols-2">
      <div className="rounded-[20px] bg-gradient-to-br from-[#21544E] to-[#2d7a6f] text-white p-6 md:p-8 shadow-lg">
        <div className="flex items-center gap-3 mb-3">
          <Wallet className="size-5" />
          <span className="text-[14px] font-light text-white/80">
            {t("availableBalance")}
          </span>
        </div>
        <p className="text-[40px] md:text-[48px] font-bold tracking-tight leading-none">
          ₪{data.activeBalance.toFixed(2)}
        </p>
        {data.activeBalance > 0 ? (
          <Link
            href="/discovery"
            className="mt-5 inline-flex items-center gap-2 rounded-[10px] bg-white/15 hover:bg-white/25 transition-colors px-4 py-2 text-[14px] font-medium"
          >
            {t("bookWithCredit")}
            <ArrowLeft className="size-4" />
          </Link>
        ) : (
          <p className="text-[13px] font-light text-white/70 mt-3">
            {t("emptyBalanceHint")}
          </p>
        )}
      </div>

      {/* Treatments balance — counted in sessions, not shekels. */}
      <div className="rounded-[20px] border border-border bg-white p-6 md:p-8">
        <div className="flex items-center gap-3 mb-3">
          <Package className="size-5 text-primary" />
          <span className="text-[14px] font-light text-muted-foreground">
            {t("treatmentsBalance")}
          </span>
        </div>
        <p className="text-[40px] md:text-[48px] font-bold tracking-tight leading-none text-primary">
          {data.treatmentsBalance}
        </p>
        {data.packages.length > 0 ? (
          <ul className="mt-5 flex flex-col gap-1.5">
            {data.packages.map((p) => (
              <li key={p.id} className="flex items-baseline justify-between gap-3 text-[14px]">
                <span className="truncate text-black">{p.packageName}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {t("sessionsLeftOf", { left: p.remainingSessions, total: p.totalSessions })}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-muted-foreground mt-3">{t("emptyTreatmentsHint")}</p>
        )}
      </div>
      </div>

      {/* #56 — the treatments ledger, in sessions. Kept as its own list rather
          than merged into the money history: the two are different units and
          mixing them is what makes a wallet unreadable. */}
      {data.packageLedger.length > 0 && (
        <section className="mb-8">
          <h2 className="text-[20px] font-semibold text-black mb-4">{t("packageHistory")}</h2>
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

      {/* History */}
      <h2 className="text-[20px] font-semibold text-black mb-4">{t("moneyHistory")}</h2>
      {data.credits.length === 0 ? (
        <div className="rounded-[12px] border border-border bg-white py-16 text-center text-[15px] text-muted-foreground">
          {t("emptyHistory")}
        </div>
      ) : (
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
  );
}
