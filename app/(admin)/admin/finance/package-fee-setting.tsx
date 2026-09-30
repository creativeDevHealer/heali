"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/ui/form-field";
import { toast } from "sonner";
import {
  fetchPackageCancellationFeeSetting,
  savePackageCancellationFee,
} from "../packages/actions";

const QUERY_KEY = ["admin-package-cancellation-fee"] as const;

/**
 * The package cancellation fee (Terms §9.5), edited here beside the payout
 * rules because it is a platform setting like them. Deducted from every
 * package refund after the sessions already used.
 */
export function PackageCancellationFeeSetting() {
  const t = useTranslations("packagesPlus");
  const tc = useTranslations("common");
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);

  const { data: fee, isLoading } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => fetchPackageCancellationFeeSetting(),
  });

  const { mutate: save, isPending } = useMutation({
    mutationFn: (value: number) => savePackageCancellationFee(value),
    // The shown value changes the moment the admin saves; a refusal puts the
    // previous one back.
    onMutate: async (value) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const previous = queryClient.getQueryData<number>(QUERY_KEY);
      queryClient.setQueryData(QUERY_KEY, value);
      return { previous };
    },
    onSuccess: (result, _value, context) => {
      if (result.success) {
        toast.success(t("feeSettingSaved"));
        setDraft(null);
      } else {
        queryClient.setQueryData(QUERY_KEY, context?.previous);
        toast.error(result.error ?? tc("error"));
      }
    },
    onError: (_error, _value, context) => {
      queryClient.setQueryData(QUERY_KEY, context?.previous);
      toast.error(tc("error"));
    },
  });

  return (
    <section className="rounded-[12px] border border-border bg-white p-5">
      <h2 className="mb-3 text-[17px] font-semibold text-black">{t("feeSettingTitle")}</h2>
      {isLoading ? (
        <Spinner size="sm" />
      ) : draft !== null ? (
        <div className="flex flex-wrap items-end gap-3">
          <FormField label={t("feeSettingLabel")} htmlFor="pkgCancellationFee">
            <Input
              id="pkgCancellationFee"
              type="number"
              min={0}
              step="0.01"
              className="w-[140px]"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          </FormField>
          <Button
            disabled={isPending || draft.trim() === ""}
            onClick={() => {
              const value = Number(draft);
              if (!Number.isFinite(value) || value < 0) {
                toast.error(t("feeSettingError"));
                return;
              }
              save(value);
            }}
          >
            {isPending ? <Spinner size="sm" className="border-white/30 border-t-white" /> : tc("save")}
          </Button>
          <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => setDraft(null)}>
            {tc("cancel")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2 text-[14px]">
          <span>
            {t("feeSettingLabel")}: <strong>{t("feeSettingValue", { amount: fee ?? 0 })}</strong>
          </span>
          <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => setDraft(String(fee ?? 0))}>
            {tc("edit")}
          </Button>
        </div>
      )}
      <p className="mt-3 text-[12px] text-muted-foreground">{t("feeSettingNote")}</p>
    </section>
  );
}
