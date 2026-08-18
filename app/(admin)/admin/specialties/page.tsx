"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import {
  fetchPendingSpecialties,
  approvePendingSpecialty,
  rejectPendingSpecialty,
} from "./actions";

interface PendingSpecialty {
  id: string;
  name: string;
  domainName: string;
  createdAt: string;
}

export default function AdminSpecialtiesPage() {
  const t = useTranslations("admin");
  const tc = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PendingSpecialty | null>(null);

  const { data: items = [], isLoading } = useQuery<PendingSpecialty[]>({
    queryKey: ["admin-pending-specialties"],
    queryFn: fetchPendingSpecialties,
  });

  /** Drop the decided row from the cache rather than re-fetching the queue. */
  const removeFromCache = (id: string) =>
    queryClient.setQueryData<PendingSpecialty[]>(["admin-pending-specialties"], (prev) =>
      (prev ?? []).filter((s) => s.id !== id)
    );

  const handleApprove = async (id: string) => {
    setBusyId(id);
    const result = await approvePendingSpecialty(id);
    if (result.success) {
      toast.success(t("specialties.toastApproved"));
      removeFromCache(id);
    } else {
      toast.error(result.error ?? tc("error"));
    }
    setBusyId(null);
  };

  const handleReject = async () => {
    if (!rejectTarget) return;
    setBusyId(rejectTarget.id);
    const result = await rejectPendingSpecialty(rejectTarget.id);
    if (result.success) {
      toast.success(t("specialties.toastRejected"));
      removeFromCache(rejectTarget.id);
    } else {
      toast.error(result.error ?? tc("error"));
    }
    setBusyId(null);
    setRejectTarget(null);
  };

  return (
    <div>
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">
        {t("specialties.title")}
      </h1>
      <p className="text-muted-foreground text-[14px] mb-6">{t("specialties.intro")}</p>

      {isLoading ? (
        <div className="flex justify-center py-20"><Spinner /></div>
      ) : items.length === 0 ? (
        <div className="rounded-[12px] border border-border bg-white py-12 text-center text-muted-foreground">
          {t("specialties.empty")}
        </div>
      ) : (
        <div className="rounded-[12px] border border-border bg-white overflow-x-auto">
          <table className="w-full text-[14px]">
            <thead><tr className="border-b border-border text-[13px] text-muted-foreground">
              <th className="text-right py-3 px-4 font-medium">{t("specialties.colName")}</th>
              <th className="text-right py-3 px-4 font-medium">{t("specialties.colDomain")}</th>
              <th className="text-right py-3 px-4 font-medium">{t("specialties.colCreated")}</th>
              <th className="py-3 px-4 w-[200px]"></th>
            </tr></thead>
            <tbody>
              {items.map((s) => (
                <tr key={s.id} className="border-b border-border/50 last:border-0">
                  <td className="py-3 px-4 text-black font-medium">{s.name}</td>
                  <td className="py-3 px-4 text-muted-foreground">{s.domainName}</td>
                  <td className="py-3 px-4 text-muted-foreground">
                    {new Date(s.createdAt).toLocaleDateString(
                      locale === "he" ? "he-IL" : "en-GB"
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2 justify-end">
                      <Button
                        size="sm"
                        onClick={() => handleApprove(s.id)}
                        disabled={busyId === s.id}
                        className="bg-accent text-black gap-1"
                      >
                        <Check className="size-4" />
                        {t("approve")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setRejectTarget(s)}
                        disabled={busyId === s.id}
                        className="text-destructive hover:bg-destructive/5 gap-1"
                      >
                        <X className="size-4" />
                        {t("reject")}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rejectTarget && (
        <ConfirmDialog
          open
          onOpenChange={() => setRejectTarget(null)}
          title={t("specialties.rejectTitle")}
          description={t("specialties.rejectDescription", { name: rejectTarget.name })}
          confirmLabel={t("reject")}
          onConfirm={handleReject}
          destructive
        />
      )}
    </div>
  );
}
