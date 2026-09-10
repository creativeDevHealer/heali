"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import {
  SITE_COPY_SLOTS,
  type SiteCopyKey,
  type SiteCopySetting,
} from "@/lib/settings/site-copy-slots";
import { fetchSiteCopyForAdmin, saveSiteCopy } from "./actions";

/**
 * Homepage texts — admin requirements, 2026-09 (section 6). Each field shows
 * the current default as its placeholder; leaving it blank keeps the default.
 */
export default function AdminSiteContentPage() {
  const t = useTranslations("adminPanel.siteContent");
  const tLanding = useTranslations("landing");
  const tc = useTranslations("common");
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Record<string, { value: string; valueEn: string }> | null>(null);

  const { data: stored, isLoading } = useQuery({
    queryKey: ["admin-site-copy"],
    queryFn: fetchSiteCopyForAdmin,
  });

  // Seeded from the stored rows the first time they arrive.
  const values =
    draft ??
    Object.fromEntries(
      SITE_COPY_SLOTS.map((s) => {
        const row = stored?.find((r) => r.key === s.key);
        return [s.key, { value: row?.value ?? "", valueEn: row?.valueEn ?? "" }];
      })
    );

  const { mutate: save, isPending } = useMutation({
    mutationFn: () =>
      saveSiteCopy(
        SITE_COPY_SLOTS.map((s) => ({
          key: s.key,
          value: values[s.key]?.value ?? "",
          valueEn: values[s.key]?.valueEn ?? "",
        })) as SiteCopySetting[]
      ),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("saved"));
        setDraft(null);
        queryClient.invalidateQueries({ queryKey: ["admin-site-copy"] });
      } else toast.error(t("saveFailed"));
    },
    onError: () => toast.error(t("saveFailed")),
  });

  const update = (key: SiteCopyKey, field: "value" | "valueEn", text: string) =>
    setDraft({ ...values, [key]: { ...values[key], [field]: text } });

  if (isLoading) return <div className="flex justify-center py-20"><Spinner /></div>;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] md:text-[36px] font-bold text-black">{t("title")}</h1>
          <p className="text-[14px] text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Button disabled={isPending} onClick={() => save()} className="bg-accent text-black">
          {isPending ? <Spinner size="sm" /> : tc("save")}
        </Button>
      </div>

      {(["hero", "sections"] as const).map((group) => (
        <section key={group} className="mb-6 rounded-[12px] border border-border bg-white p-5">
          <h2 className="mb-4 text-[17px] font-semibold text-black">{t(`group.${group}`)}</h2>
          <div className="flex flex-col gap-5">
            {SITE_COPY_SLOTS.filter((s) => s.group === group).map((slot) => (
              <div key={slot.key} className="grid gap-2 md:grid-cols-[200px_1fr_1fr] md:items-center">
                <label className="text-[14px] font-medium text-black">{t(`slot.${slot.key}`)}</label>
                <Input
                  value={values[slot.key]?.value ?? ""}
                  onChange={(e) => update(slot.key, "value", e.target.value)}
                  placeholder={tLanding(slot.key)}
                  aria-label={`${t(`slot.${slot.key}`)} — ${t("hebrew")}`}
                />
                <Input
                  dir="ltr"
                  value={values[slot.key]?.valueEn ?? ""}
                  onChange={(e) => update(slot.key, "valueEn", e.target.value)}
                  placeholder={t("englishPlaceholder")}
                  aria-label={`${t(`slot.${slot.key}`)} — ${t("english")}`}
                />
              </div>
            ))}
          </div>
        </section>
      ))}
      <p className="text-[13px] text-muted-foreground">{t("blankHint")}</p>
    </div>
  );
}
