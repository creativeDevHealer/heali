"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Wallet, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import { fetchPendingPayouts, markPayoutAsPaid, type PayoutGroup } from "./actions";

export default function AdminPayoutsPage() {
  const t = useTranslations("admin.payouts");
  const locale = useLocale();
  const numberLocale = locale === "he" ? "he-IL" : "en-GB";
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<PayoutGroup | null>(null);

  const { data: groups = [], isLoading, isError, refetch } = useQuery({
    queryKey: ["admin-payouts"],
    queryFn: fetchPendingPayouts,
  });

  const handleMarkPaid = async () => {
    if (!confirmTarget) return;
    setBusyId(confirmTarget.practitionerId);
    const result = await markPayoutAsPaid(confirmTarget.bookingIds);
    if (result.success) {
      toast.success(t("toastMarkedPaid", { count: confirmTarget.bookingCount }));
      void refetch();
    } else {
      toast.error(result.error);
    }
    setBusyId(null);
    setConfirmTarget(null);
  };

  const totalOwed = groups.reduce((s, g) => s + g.amountOwed, 0);

  return (
    <div>
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">{t("title")}</h1>
      <p className="text-muted-foreground text-[14px] mb-6">{t("subtitle")}</p>

      {!isLoading && groups.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          <div className="rounded-[12px] border border-border bg-white p-4">
            <p className="text-[13px] text-muted-foreground">{t("statTherapists")}</p>
            <p className="text-[24px] font-bold text-black">{groups.length}</p>
          </div>
          <div className="rounded-[12px] border border-border bg-white p-4">
            <p className="text-[13px] text-muted-foreground">{t("statSessions")}</p>
            <p className="text-[24px] font-bold text-black">
              {groups.reduce((s, g) => s + g.bookingCount, 0)}
            </p>
          </div>
          <div className="rounded-[12px] border border-border bg-white p-4">
            <p className="text-[13px] text-muted-foreground">{t("statTotal")}</p>
            <p className="text-[24px] font-bold text-primary">
              ₪{totalOwed.toLocaleString(numberLocale)}
            </p>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-20"><Spinner /></div>
      ) : isError ? (
        <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3">
          <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
          <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">
            {t("retry")}
          </Button>
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-[12px] border border-border bg-white py-12 text-center text-muted-foreground">
          <Wallet className="size-10 mx-auto mb-3 text-muted-foreground/50" />
          <p>{t("empty")}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map((g) => {
            const hasBankDetails =
              g.bankName && g.bankAccountNumber && g.bankBranchNumber && g.bankNumber;
            return (
              <div
                key={g.practitionerId}
                className="rounded-[12px] border border-border bg-white p-6 flex flex-col md:flex-row md:items-center gap-4"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-[18px] font-semibold text-black">{g.practitionerName}</h3>
                    <span className="text-[22px] font-bold text-primary">
                      ₪{g.amountOwed.toLocaleString(numberLocale)}
                    </span>
                  </div>
                  <p className="text-[13px] text-muted-foreground mb-3">
                    {t("groupMeta", {
                      count: g.bookingCount,
                      oldest: g.oldestUnpaidAt ?? "—",
                    })}
                  </p>
                  {hasBankDetails ? (
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[13px]">
                      <div>
                        <div className="text-muted-foreground">{t("bankName")}</div>
                        <div className="text-black font-medium">{g.bankName}</div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">{t("bankNumber")}</div>
                        <div className="text-black font-medium">{g.bankNumber}</div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">{t("bankBranch")}</div>
                        <div className="text-black font-medium">{g.bankBranchNumber}</div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">{t("bankAccount")}</div>
                        <div className="text-black font-medium">{g.bankAccountNumber}</div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-[8px] bg-destructive/5 text-destructive text-[13px] px-3 py-2">
                      {t("bankDetailsMissing")}
                    </div>
                  )}
                </div>

                <Button
                  type="button"
                  onClick={() => setConfirmTarget(g)}
                  disabled={busyId === g.practitionerId || !hasBankDetails}
                  className="bg-accent text-black w-full md:w-[160px] gap-2 shrink-0"
                >
                  {busyId === g.practitionerId ? <Spinner size="sm" /> : <Check className="size-4" />}
                  {t("markPaid")}
                </Button>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={!!confirmTarget}
        onOpenChange={(open) => !open && setConfirmTarget(null)}
        title={t("confirmTitle")}
        description={
          confirmTarget
            ? t("confirmDescription", {
                count: confirmTarget.bookingCount,
                name: confirmTarget.practitionerName,
                amount: confirmTarget.amountOwed.toLocaleString(numberLocale),
              })
            : ""
        }
        confirmLabel={t("markPaid")}
        onConfirm={handleMarkPaid}
      />
    </div>
  );
}
