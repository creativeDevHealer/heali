"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import type {
  EventTypeSetting,
  GiftPackageSetting,
  LandingCardSetting,
} from "@/lib/settings/b2b";
// Client-safe: no server-only imports behind it.
import {
  LANDING_COPY_SLOTS,
  type LandingCopySetting,
} from "@/lib/settings/landing-copy-slots";
import {
  fetchB2bConfig,
  saveGiftPackages,
  saveEventTypes,
  savePricing,
  saveLandingCards,
  saveLandingCopy,
} from "./actions";

/**
 * B2B configuration — notes #94, #95, #96, #99.
 *
 * Each block saves independently: these are unrelated settings that happen to
 * share a page, and one failing validation shouldn't block the others.
 */
export default function B2bSettingsPage() {
  const t = useTranslations("admin.b2bSettings");
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["admin-b2b-settings"],
    queryFn: fetchB2bConfig,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin-b2b-settings"] });

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <Spinner />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-[12px] border border-border bg-white py-12 text-center text-muted-foreground">
        {t("noPermission")}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-[28px] font-bold text-black md:text-[36px]">{t("title")}</h1>
        <p className="mt-1 text-[14px] text-muted-foreground">{t("subtitle")}</p>
      </div>

      <PackagesBlock initial={data.giftPackages} onSaved={refresh} />
      <EventTypesBlock initial={data.eventTypes} onSaved={refresh} />
      <PricingBlock
        initial={{
          minGiftAmount: data.minGiftAmount,
          minRetainerAmount: data.minRetainerAmount,
          amountPresets: data.amountPresets,
          creditPrice: data.creditPrice,
        }}
        onSaved={refresh}
      />
      <LandingBlock initial={data.landingCards} onSaved={refresh} />
      <LandingCopyBlock initial={data.landingCopy} onSaved={refresh} />
    </div>
  );
}

function Block({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[14px] border border-border bg-white p-5">
      <h2 className="text-[18px] font-medium text-black">{title}</h2>
      <p className="mb-4 mt-1 text-[13px] text-muted-foreground">{note}</p>
      {children}
    </section>
  );
}

function PackagesBlock({
  initial,
  onSaved,
}: {
  initial: GiftPackageSetting[];
  onSaved: () => void;
}) {
  const t = useTranslations("admin.b2bSettings");
  const tCommon = useTranslations("common");
  const [rows, setRows] = useState(initial);

  const { mutate: save, isPending } = useMutation({
    mutationFn: () => saveGiftPackages(rows),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("toastPackagesSaved"));
        onSaved();
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  const update = (i: number, patch: Partial<GiftPackageSetting>) =>
    setRows(rows.map((r, index) => (index === i ? { ...r, ...patch } : r)));

  return (
    <Block title={t("packagesTitle")} note={t("packagesNote")}>
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-muted-foreground">{t("englishOptional")}</p>
        {rows.map((row, i) => (
          <div key={i} className="rounded-[10px] border border-border p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t("fieldName")} htmlFor={`pkg-label-${i}`}>
                <Input
                  id={`pkg-label-${i}`}
                  value={row.label}
                  onChange={(e) => update(i, { label: e.target.value })}
                />
              </FormField>
              <FormField label={t("fieldNameEn")} htmlFor={`pkg-label-en-${i}`}>
                <Input
                  id={`pkg-label-en-${i}`}
                  dir="ltr"
                  value={row.labelEn ?? ""}
                  onChange={(e) => update(i, { labelEn: e.target.value })}
                />
              </FormField>
              <FormField label={t("fieldKey")} htmlFor={`pkg-key-${i}`}>
                <Input
                  id={`pkg-key-${i}`}
                  value={row.key}
                  onChange={(e) => update(i, { key: e.target.value })}
                />
              </FormField>
              <FormField label={t("fieldSessions")} htmlFor={`pkg-sessions-${i}`}>
                <Input
                  id={`pkg-sessions-${i}`}
                  type="number"
                  min={0}
                  value={row.sessions}
                  onChange={(e) => update(i, { sessions: Number(e.target.value) })}
                />
              </FormField>
              <FormField label={t("fieldPricePerSession")} htmlFor={`pkg-price-${i}`}>
                <Input
                  id={`pkg-price-${i}`}
                  type="number"
                  min={0}
                  value={row.pricePerSession}
                  onChange={(e) => update(i, { pricePerSession: Number(e.target.value) })}
                />
              </FormField>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t("fieldDescription")} htmlFor={`pkg-desc-${i}`}>
                <Input
                  id={`pkg-desc-${i}`}
                  value={row.description}
                  onChange={(e) => update(i, { description: e.target.value })}
                />
              </FormField>
              <FormField label={t("fieldDescriptionEn")} htmlFor={`pkg-desc-en-${i}`}>
                <Input
                  id={`pkg-desc-en-${i}`}
                  dir="ltr"
                  value={row.descriptionEn ?? ""}
                  onChange={(e) => update(i, { descriptionEn: e.target.value })}
                />
              </FormField>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[13px] tabular-nums text-muted-foreground">
                {row.sessions > 0 && row.pricePerSession > 0
                  ? t("packageTotal", { amount: row.sessions * row.pricePerSession })
                  : t("openAmount")}
              </span>
              <button
                type="button"
                onClick={() => setRows(rows.filter((_, index) => index !== i))}
                className="flex items-center gap-1.5 text-[13px] text-destructive hover:underline"
              >
                <Trash2 className="size-4" />
                {tCommon("delete")}
              </button>
            </div>
          </div>
        ))}

        <div className="flex gap-3">
          <Button disabled={isPending} onClick={() => save()}>
            {t("savePackages")}
          </Button>
          <Button
            variant="secondary"
            className="bg-[#f4f7f7]"
            onClick={() =>
              setRows([
                ...rows,
                {
                  key: "",
                  label: "",
                  description: "",
                  labelEn: "",
                  descriptionEn: "",
                  sessions: 0,
                  pricePerSession: 0,
                },
              ])
            }
          >
            <Plus className="size-4" />
            {t("newPackage")}
          </Button>
        </div>
      </div>
    </Block>
  );
}

function EventTypesBlock({
  initial,
  onSaved,
}: {
  initial: EventTypeSetting[];
  onSaved: () => void;
}) {
  const t = useTranslations("admin.b2bSettings");
  const tCommon = useTranslations("common");
  const [rows, setRows] = useState(initial);

  const { mutate: save, isPending } = useMutation({
    mutationFn: () => saveEventTypes(rows),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("toastEventTypesSaved"));
        onSaved();
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  const update = (i: number, patch: Partial<EventTypeSetting>) =>
    setRows(rows.map((r, index) => (index === i ? { ...r, ...patch } : r)));

  return (
    <Block title={t("eventTypesTitle")} note={t("eventTypesNote")}>
      <div className="flex flex-col gap-3">
        <p className="text-[13px] text-muted-foreground">{t("englishOptional")}</p>
        {rows.map((row, i) => (
          <div key={i} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_1fr_auto]">
            <FormField label={t("fieldKey")} htmlFor={`evt-key-${i}`}>
              <Input
                id={`evt-key-${i}`}
                value={row.key}
                onChange={(e) => update(i, { key: e.target.value })}
              />
            </FormField>
            <FormField label={t("fieldName")} htmlFor={`evt-label-${i}`}>
              <Input
                id={`evt-label-${i}`}
                value={row.label}
                onChange={(e) => update(i, { label: e.target.value })}
              />
            </FormField>
            <FormField label={t("fieldNameEn")} htmlFor={`evt-label-en-${i}`}>
              <Input
                id={`evt-label-en-${i}`}
                dir="ltr"
                value={row.labelEn ?? ""}
                onChange={(e) => update(i, { labelEn: e.target.value })}
              />
            </FormField>
            <FormField label={t("fieldSourceDate")} htmlFor={`evt-field-${i}`}>
              <select
                id={`evt-field-${i}`}
                value={row.field}
                onChange={(e) =>
                  update(i, { field: e.target.value as EventTypeSetting["field"] })
                }
                className="h-12 w-full rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
              >
                <option value="date_of_birth">{t("sourceDateOfBirth")}</option>
                <option value="start_date">{t("sourceStartDate")}</option>
              </select>
            </FormField>
            <button
              type="button"
              onClick={() => setRows(rows.filter((_, index) => index !== i))}
              aria-label={t("deleteEventType")}
              className="mb-3 text-destructive hover:opacity-70"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}

        <div className="flex gap-3">
          <Button disabled={isPending} onClick={() => save()}>
            {t("saveEventTypes")}
          </Button>
          <Button
            variant="secondary"
            className="bg-[#f4f7f7]"
            onClick={() =>
              setRows([...rows, { key: "", label: "", labelEn: "", field: "date_of_birth" }])
            }
          >
            <Plus className="size-4" />
            {t("newEventType")}
          </Button>
        </div>
      </div>
    </Block>
  );
}

function PricingBlock({
  initial,
  onSaved,
}: {
  initial: { minGiftAmount: number; minRetainerAmount: number; amountPresets: number[]; creditPrice: number };
  onSaved: () => void;
}) {
  const t = useTranslations("admin.b2bSettings");
  const tCommon = useTranslations("common");
  const [minGift, setMinGift] = useState(String(initial.minGiftAmount));
  const [minRetainer, setMinRetainer] = useState(String(initial.minRetainerAmount));
  const [presets, setPresets] = useState(initial.amountPresets.join(", "));
  const [creditPrice, setCreditPrice] = useState(String(initial.creditPrice));

  const { mutate: save, isPending } = useMutation({
    mutationFn: () =>
      savePricing({
        minGiftAmount: Number(minGift),
        minRetainerAmount: Number(minRetainer),
        creditPrice: Number(creditPrice),
        amountPresets: presets
          .split(",")
          .map((v) => Number(v.trim()))
          .filter((v) => !Number.isNaN(v)),
      }),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("toastPricingSaved"));
        onSaved();
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  return (
    <Block title={t("pricingTitle")} note={t("pricingNote")}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Client notes 2026-10-20 — benefits are bought in whole credits. */}
        <FormField label={t("fieldCreditPrice")} htmlFor="creditPrice">
          <Input
            id="creditPrice"
            type="number"
            min={1}
            value={creditPrice}
            onChange={(e) => setCreditPrice(e.target.value)}
          />
        </FormField>
        <FormField label={t("fieldMinGiftAmount")} htmlFor="minGift">
          <Input
            id="minGift"
            type="number"
            min={1}
            value={minGift}
            onChange={(e) => setMinGift(e.target.value)}
          />
        </FormField>
        <FormField label={t("fieldMinRetainerAmount")} htmlFor="minRetainer">
          <Input
            id="minRetainer"
            type="number"
            min={150}
            value={minRetainer}
            onChange={(e) => setMinRetainer(e.target.value)}
          />
        </FormField>
        <FormField label={t("fieldAmountPresets")} htmlFor="presets">
          <Input id="presets" value={presets} onChange={(e) => setPresets(e.target.value)} />
        </FormField>
      </div>
      <div className="mt-4">
        <Button disabled={isPending} onClick={() => save()}>
          {t("savePricing")}
        </Button>
      </div>
    </Block>
  );
}

function LandingBlock({
  initial,
  onSaved,
}: {
  initial: LandingCardSetting[];
  onSaved: () => void;
}) {
  const t = useTranslations("admin.b2bSettings");
  const tCommon = useTranslations("common");
  const [rows, setRows] = useState(initial);

  const { mutate: save, isPending } = useMutation({
    mutationFn: () => saveLandingCards(rows),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("toastLandingSaved"));
        onSaved();
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  const update = (i: number, patch: Partial<LandingCardSetting>) =>
    setRows(rows.map((r, index) => (index === i ? { ...r, ...patch } : r)));

  return (
    <Block title={t("landingTitle")} note={t("landingNote")}>
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-muted-foreground">{t("englishOptional")}</p>
        {rows.map((row, i) => (
          <div key={i} className="flex flex-col gap-3 rounded-[10px] border border-border p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t("fieldCardTitle")} htmlFor={`card-title-${i}`}>
                <Input
                  id={`card-title-${i}`}
                  value={row.title}
                  onChange={(e) => update(i, { title: e.target.value })}
                />
              </FormField>
              <FormField label={t("fieldCardTitleEn")} htmlFor={`card-title-en-${i}`}>
                <Input
                  id={`card-title-en-${i}`}
                  dir="ltr"
                  value={row.titleEn ?? ""}
                  onChange={(e) => update(i, { titleEn: e.target.value })}
                />
              </FormField>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t("fieldCardTagline")} htmlFor={`card-tagline-${i}`}>
                <Input
                  id={`card-tagline-${i}`}
                  value={row.tagline ?? ""}
                  onChange={(e) => update(i, { tagline: e.target.value })}
                />
              </FormField>
              <FormField label={t("fieldCardTaglineEn")} htmlFor={`card-tagline-en-${i}`}>
                <Input
                  id={`card-tagline-en-${i}`}
                  dir="ltr"
                  value={row.taglineEn ?? ""}
                  onChange={(e) => update(i, { taglineEn: e.target.value })}
                />
              </FormField>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t("fieldCardBody")} htmlFor={`card-body-${i}`}>
                <textarea
                  id={`card-body-${i}`}
                  value={row.body}
                  onChange={(e) => update(i, { body: e.target.value })}
                  rows={3}
                  className="w-full rounded-[10px] border border-border-input bg-white p-3 text-[15px]"
                />
              </FormField>
              <FormField label={t("fieldCardBodyEn")} htmlFor={`card-body-en-${i}`}>
                <textarea
                  id={`card-body-en-${i}`}
                  dir="ltr"
                  value={row.bodyEn ?? ""}
                  onChange={(e) => update(i, { bodyEn: e.target.value })}
                  rows={3}
                  className="w-full rounded-[10px] border border-border-input bg-white p-3 text-[15px]"
                />
              </FormField>
            </div>
            <button
              type="button"
              onClick={() => setRows(rows.filter((_, index) => index !== i))}
              className="flex items-center gap-1.5 self-start text-[13px] text-destructive hover:underline"
            >
              <Trash2 className="size-4" />
              {tCommon("delete")}
            </button>
          </div>
        ))}

        <div className="flex gap-3">
          <Button disabled={isPending} onClick={() => save()}>
            {t("saveLandingCards")}
          </Button>
          <Button
            variant="secondary"
            className="bg-[#f4f7f7]"
            onClick={() =>
              setRows([
                ...rows,
                { key: `card-${rows.length + 1}`, title: "", body: "", titleEn: "", bodyEn: "" },
              ])
            }
          >
            <Plus className="size-4" />
            {t("newCard")}
          </Button>
        </div>
      </div>
    </Block>
  );
}

/**
 * #99 — the landing page's hero, section headings and button labels.
 *
 * Every slot is optional. Blank means "use the shipped copy", so the
 * placeholder shows what will render if the field is left empty, and clearing a
 * field is how an admin reverts rather than a way to blank the page.
 */
function LandingCopyBlock({
  initial,
  onSaved,
}: {
  initial: LandingCopySetting[];
  onSaved: () => void;
}) {
  const t = useTranslations("admin.b2bSettings");
  const tCommon = useTranslations("common");
  const [rows, setRows] = useState<LandingCopySetting[]>(() =>
    LANDING_COPY_SLOTS.map((slot) => {
      const existing = initial.find((r) => r.key === slot.key);
      return {
        key: slot.key,
        value: existing?.value ?? "",
        valueEn: existing?.valueEn ?? "",
      };
    })
  );

  const { mutate: save, isPending } = useMutation({
    mutationFn: () => saveLandingCopy(rows),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("toastLandingCopySaved"));
        onSaved();
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  const update = (key: string, patch: Partial<LandingCopySetting>) =>
    setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <Block title={t("landingCopyTitle")} note={t("landingCopyNote")}>
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-muted-foreground">{t("landingCopyBlankHint")}</p>
        {rows.map((row) => (
          <div key={row.key} className="grid gap-3 sm:grid-cols-2">
            <FormField label={t(`slot.${row.key}`)} htmlFor={`copy-he-${row.key}`}>
              <Input
                id={`copy-he-${row.key}`}
                value={row.value}
                onChange={(e) => update(row.key, { value: e.target.value })}
                placeholder={t("landingCopyDefaultPlaceholder")}
              />
            </FormField>
            <FormField label={t("fieldNameEn")} htmlFor={`copy-en-${row.key}`}>
              <Input
                id={`copy-en-${row.key}`}
                value={row.valueEn ?? ""}
                onChange={(e) => update(row.key, { valueEn: e.target.value })}
                placeholder={t("landingCopyDefaultPlaceholder")}
              />
            </FormField>
          </div>
        ))}
        <Button disabled={isPending} onClick={() => save()} className="self-start">
          {t("saveLandingCopy")}
        </Button>
      </div>
    </Block>
  );
}
