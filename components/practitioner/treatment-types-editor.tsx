"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2, Upload, X, Check } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import {
  DEFAULT_SESSION_MINUTES,
  MAX_SESSION_MINUTES,
  MIN_SESSION_MINUTES,
} from "@/lib/availability/duration";
import {
  fetchDomains,
  fetchSpecialties,
  fetchMyTreatmentTypes,
  type TreatmentTypeBlockInput,
} from "@/app/(practitioner)/practitioner-onboarding/actions";

export interface TaxonomyItem {
  id: string;
  name: string;
}

/** One editable block plus UI-only state. */
export interface BlockDraft extends TreatmentTypeBlockInput {
  key: string;
  typeQuery: string;
  specialtyQuery: string;
  status?: string;
}

export const emptyBlock = (): BlockDraft => ({
  key: crypto.randomUUID(),
  domainId: null,
  customDomainName: null,
  specialtyIds: [],
  customSpecialtyNames: [],
  price: 0,
  certificateUrl: null,
  invoiceUrls: [],
  durationMinutes: DEFAULT_SESSION_MINUTES,
  typeQuery: "",
  specialtyQuery: "",
});

/** Strip the UI-only fields before sending to the server. */
export function toPayload(blocks: BlockDraft[]): TreatmentTypeBlockInput[] {
  return blocks.map((b) => ({
    id: b.id,
    domainId: b.domainId,
    customDomainName: b.customDomainName,
    specialtyIds: b.specialtyIds,
    customSpecialtyNames: b.customSpecialtyNames,
    price: b.price,
    certificateUrl: b.certificateUrl,
    invoiceUrls: b.invoiceUrls,
    durationMinutes: b.durationMinutes,
  }));
}

/** Loads the taxonomy and the therapist's existing blocks. */
export function useTreatmentTypeData() {
  const [blocks, setBlocks] = useState<BlockDraft[]>([]);
  const [domains, setDomains] = useState<TaxonomyItem[]>([]);
  const [specialties, setSpecialties] = useState<TaxonomyItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function load() {
      const [allDomains, existing] = await Promise.all([fetchDomains(), fetchMyTreatmentTypes()]);
      setDomains(allDomains as TaxonomyItem[]);
      setBlocks(
        existing.length > 0
          ? existing.map((b) => ({ ...b, key: b.id, typeQuery: "", specialtyQuery: "" }))
          : [emptyBlock()]
      );
      setIsLoading(false);
    }
    void load();
  }, []);

  // Specialty suggestions follow whichever domains are currently chosen.
  const domainIds = blocks.map((b) => b.domainId).filter(Boolean) as string[];
  const domainKey = domainIds.join(",");

  useEffect(() => {
    if (!domainKey) return; // nothing chosen yet — derived below, not stored
    void fetchSpecialties(domainKey.split(",")).then((rows) =>
      setSpecialties(rows as TaxonomyItem[])
    );
  }, [domainKey]);

  // Derived rather than cleared in the effect: with no domain chosen there are
  // no suggestions to offer, and writing state synchronously here would cause
  // a cascading render.
  const visibleSpecialties = domainKey ? specialties : [];

  return { blocks, setBlocks, domains, specialties: visibleSpecialties, isLoading };
}

/**
 * Treatment-type block editor — therapist notes #16–#21 (onboarding) and
 * #43–#46 (the same fields, reachable later from the business profile).
 *
 * Note #39 asks that the profile show exactly what onboarding captured, so both
 * surfaces render this one component rather than two copies that drift.
 */
export function TreatmentTypesEditor({
  blocks,
  setBlocks,
  domains,
  specialties,
  /** #43 — the profile shows an approval badge per block; onboarding doesn't. */
  showStatus = false,
}: {
  blocks: BlockDraft[];
  setBlocks: React.Dispatch<React.SetStateAction<BlockDraft[]>>;
  domains: TaxonomyItem[];
  specialties: TaxonomyItem[];
  showStatus?: boolean;
}) {
  const t = useTranslations("practitioner.treatmentTypes");
  const tOptions = useTranslations("bookingOptions");
  const patch = (key: string, changes: Partial<BlockDraft>) =>
    setBlocks((prev) => prev.map((b) => (b.key === key ? { ...b, ...changes } : b)));

  return (
    <div className="flex flex-col gap-6">
      {blocks.map((block, index) => (
        <div
          key={block.key}
          className="flex flex-col gap-4 rounded-[12px] border border-border-input bg-white p-4"
        >
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[15px] font-medium text-foreground">
              {t("blockLabel", { index: index + 1 })}
              {showStatus && block.status && <StatusPill status={block.status} />}
            </span>
            {blocks.length > 1 && (
              <button
                type="button"
                onClick={() => setBlocks((prev) => prev.filter((b) => b.key !== block.key))}
                className="flex items-center gap-1 text-[14px] text-destructive hover:underline"
              >
                <Trash2 className="size-4" />
                {t("remove")}
              </button>
            )}
          </div>

          {/* #16 — unmatched text becomes a custom chip, off the public
              profile and out of search until admin approves it */}
          <ChipField
            label={t("domainLabel")}
            addLabel={t("addDomain")}
            query={block.typeQuery}
            onQuery={(v) => patch(block.key, { typeQuery: v })}
            options={domains}
            selectedIds={block.domainId ? [block.domainId] : []}
            customNames={block.customDomainName ? [block.customDomainName] : []}
            single
            onPick={(item) =>
              patch(block.key, { domainId: item.id, customDomainName: null, typeQuery: "" })
            }
            onCustom={(name) =>
              patch(block.key, { customDomainName: name, domainId: null, typeQuery: "" })
            }
            onRemove={() => patch(block.key, { domainId: null, customDomainName: null })}
            optionName={(id) => domains.find((d) => d.id === id)?.name ?? ""}
          />

          {/* #17 — same pattern for specializations */}
          <ChipField
            label={t("specialtiesLabel")}
            addLabel={t("addSpecialty")}
            query={block.specialtyQuery}
            onQuery={(v) => patch(block.key, { specialtyQuery: v })}
            options={specialties}
            selectedIds={block.specialtyIds}
            customNames={block.customSpecialtyNames}
            onPick={(item) =>
              patch(block.key, {
                specialtyIds: [...new Set([...block.specialtyIds, item.id])],
                specialtyQuery: "",
              })
            }
            onCustom={(name) =>
              patch(block.key, {
                customSpecialtyNames: [...new Set([...block.customSpecialtyNames, name])],
                specialtyQuery: "",
              })
            }
            onRemove={(id, isCustom) =>
              patch(block.key, {
                specialtyIds: isCustom
                  ? block.specialtyIds
                  : block.specialtyIds.filter((s) => s !== id),
                customSpecialtyNames: isCustom
                  ? block.customSpecialtyNames.filter((n) => n !== id)
                  : block.customSpecialtyNames,
              })
            }
            optionName={(id) => specialties.find((s) => s.id === id)?.name ?? ""}
          />

          {/* #18 — VAT-inclusive, capped by the private clinic rate */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[14px] font-medium text-foreground">{t("priceLabel")}</label>
            <Input
              type="number"
              min={0}
              value={block.price || ""}
              onChange={(e) => patch(block.key, { price: Number(e.target.value) })}
              placeholder="0"
            />
            <span className="text-[13px] text-muted-foreground">{t("vatIncluded")}</span>
            <p className="rounded-[8px] bg-[#FFF4D6] px-3 py-2 text-[13px] text-[#9A6700]">
              {t("priceCapNote")}
            </p>
          </div>

          {/* Terms §4 / Agreement §9.2 — 55 minutes unless Heali approves
              another length, which patients then see before booking */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={`duration-${block.key}`}
              className="text-[14px] font-medium text-foreground"
            >
              {tOptions("durationLabel")}
            </label>
            <Input
              id={`duration-${block.key}`}
              type="number"
              inputMode="numeric"
              min={MIN_SESSION_MINUTES}
              max={MAX_SESSION_MINUTES}
              step={5}
              value={block.durationMinutes ?? ""}
              onChange={(e) =>
                patch(block.key, {
                  durationMinutes: e.target.value === "" ? undefined : Number(e.target.value),
                })
              }
              placeholder={String(DEFAULT_SESSION_MINUTES)}
            />
            <span className="text-[13px] text-muted-foreground">
              {tOptions("durationHint", { minutes: DEFAULT_SESSION_MINUTES })}
            </span>
            {(block.durationMinutes ?? DEFAULT_SESSION_MINUTES) !== DEFAULT_SESSION_MINUTES && (
              <p className="rounded-[8px] bg-[#FFF4D6] px-3 py-2 text-[13px] text-[#9A6700]">
                {tOptions("durationNeedsApproval")}
              </p>
            )}
          </div>

          {/* #19 — one certificate per type, even when it's the same file */}
          <UploadSlot
            label={t("certificateLabel")}
            hint={t("certificateHint")}
            value={block.certificateUrl ?? null}
            endpoint="/api/upload-certificate"
            onUploaded={(url) => patch(block.key, { certificateUrl: url })}
            onClear={() => patch(block.key, { certificateUrl: null })}
          />

          {/* #20 — five separate slots */}
          <div className="flex flex-col gap-2">
            <label className="text-[14px] font-medium text-foreground">
              {t("invoicesLabel")}
            </label>
            <span className="text-[13px] text-muted-foreground">{t("invoicesHint")}</span>
            {/* One row of five even on phones — two columns left the fifth
                slot alone on its own line (client notes 2026-10-25). */}
            <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
              {[0, 1, 2, 3, 4].map((slot) => (
                <UploadSlot
                  key={slot}
                  compact
                  label={`${slot + 1}`}
                  value={block.invoiceUrls[slot] ?? null}
                  endpoint="/api/upload-client-invoice"
                  onUploaded={(url) => {
                    const next = [...block.invoiceUrls];
                    next[slot] = url;
                    patch(block.key, { invoiceUrls: next });
                  }}
                  onClear={() => {
                    const next = [...block.invoiceUrls];
                    next[slot] = "";
                    patch(block.key, { invoiceUrls: next });
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      ))}

      {/* #21 / #45 — no limit on the number of blocks */}
      <button
        type="button"
        onClick={() => setBlocks((prev) => [...prev, emptyBlock()])}
        className="flex items-center justify-center gap-2 rounded-[10px] border border-dashed border-border-input bg-white py-3 text-[15px] text-primary hover:border-primary"
      >
        <Plus className="size-4" />
        {t("addAnotherBlock")}
      </button>
    </div>
  );
}

/** #43 / #50 — approval state per treatment type. */
function StatusPill({ status }: { status: string }) {
  const tStatus = useTranslations("sharedUi");
  const config =
    status === "approved"
      ? { label: tStatus("statusApproved"), className: "bg-[#e0ffed] text-[#0d8a27]" }
      : status === "rejected"
        ? { label: tStatus("statusRejected"), className: "bg-destructive/10 text-destructive" }
        : { label: tStatus("statusPendingApproval"), className: "bg-[#FFF4D6] text-[#9A6700]" };
  return (
    <span className={cn("rounded-full px-2.5 py-0.5 text-[12px] font-medium", config.className)}>
      {config.label}
    </span>
  );
}

/** Tag/chip input with autocomplete and a free-text fallback (#16, #17). */
function ChipField({
  label,
  addLabel,
  query,
  onQuery,
  options,
  selectedIds,
  customNames,
  single,
  onPick,
  onCustom,
  onRemove,
  optionName,
}: {
  label: string;
  addLabel: string;
  query: string;
  onQuery: (v: string) => void;
  options: TaxonomyItem[];
  selectedIds: string[];
  customNames: string[];
  single?: boolean;
  onPick: (item: TaxonomyItem) => void;
  onCustom: (name: string) => void;
  onRemove: (idOrName: string, isCustom: boolean) => void;
  optionName: (id: string) => string;
}) {
  const t = useTranslations("practitioner.treatmentTypes");
  const trimmed = query.trim();
  const matches = trimmed
    ? options.filter((o) => o.name.includes(trimmed) && !selectedIds.includes(o.id)).slice(0, 6)
    : [];
  const exact = options.some((o) => o.name === trimmed);
  const atCapacity = single && (selectedIds.length > 0 || customNames.length > 0);

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-[14px] font-medium text-foreground">{label}</label>

      <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-border-input bg-white p-2">
        {selectedIds.map((id) => (
          <Chip key={id} label={optionName(id)} onRemove={() => onRemove(id, false)} />
        ))}
        {customNames.map((name) => (
          <Chip key={name} label={name} pending onRemove={() => onRemove(name, true)} />
        ))}
        {!atCapacity && (
          <input
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && trimmed) {
                e.preventDefault();
                const match = options.find((o) => o.name === trimmed);
                if (match) onPick(match);
                else onCustom(trimmed);
              }
            }}
            placeholder={addLabel}
            className="min-w-[140px] flex-1 bg-transparent px-1 py-1 text-[14px] outline-none"
          />
        )}
      </div>

      {trimmed && !atCapacity && (
        <div className="flex flex-col overflow-hidden rounded-[10px] border border-border-input bg-white">
          {matches.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onPick(m)}
              className="px-3 py-2 text-right text-[14px] hover:bg-muted"
            >
              {m.name}
            </button>
          ))}
          {!exact && (
            <button
              type="button"
              onClick={() => onCustom(trimmed)}
              className="flex items-center gap-2 px-3 py-2 text-right text-[14px] text-primary hover:bg-muted"
            >
              <Plus className="size-3.5" />
              {t("addCustom", { name: trimmed })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Chip({
  label,
  pending,
  onRemove,
}: {
  label: string;
  pending?: boolean;
  onRemove: () => void;
}) {
  const t = useTranslations("practitioner.treatmentTypes");
  const tStatus = useTranslations("sharedUi");
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px]",
        // Custom chips are visibly provisional — #16 keeps them off the public
        // profile and out of search until an admin approves them.
        pending
          ? "border border-[#f2dda0] bg-[#FFF4D6] text-[#9A6700]"
          : "bg-primary/10 text-primary"
      )}
    >
      {label}
      {pending && <span className="text-[11px]">{tStatus("statusPendingApproval")}</span>}
      <button type="button" onClick={onRemove} aria-label={t("removeItem", { label })}>
        <X className="size-3.5" />
      </button>
    </span>
  );
}

/** Single file slot backed by an existing upload route. */
function UploadSlot({
  label,
  hint,
  value,
  endpoint,
  compact,
  onUploaded,
  onClear,
}: {
  label: string;
  hint?: string;
  value: string | null;
  endpoint: string;
  compact?: boolean;
  onUploaded: (url: string) => void;
  onClear: () => void;
}) {
  const t = useTranslations("practitioner.treatmentTypes");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const upload = async (file: File) => {
    setBusy(true);
    setErr("");
    const body = new FormData();
    body.append("file", file);
    const res = await fetch(endpoint, { method: "POST", body });
    const payload = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) {
      setErr(payload?.error ?? t("uploadError"));
      return;
    }
    // The certificate route returns a public URL; the invoice route returns a
    // storage path into the private bucket. Either is fine to store.
    onUploaded(payload.url ?? payload.path);
  };

  const filled = Boolean(value);

  return (
    <div className="flex flex-col gap-1">
      {!compact && <label className="text-[14px] font-medium text-foreground">{label}</label>}
      <label
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[10px] border border-dashed px-3 text-center transition-colors",
          compact ? "h-[76px]" : "h-[110px]",
          filled
            ? "border-primary bg-primary/5"
            : "border-border-input bg-white hover:border-primary/50"
        )}
      >
        {busy ? (
          <Spinner size="sm" />
        ) : filled ? (
          <Check className="size-5 text-primary" />
        ) : (
          <Upload className="size-5 text-muted-foreground" />
        )}
        <span className="text-[12px] text-muted-foreground">{compact ? label : hint}</span>
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
          }}
        />
      </label>
      {filled && (
        <button
          type="button"
          onClick={onClear}
          className="self-start text-[12px] text-destructive hover:underline"
        >
          {t("removeFile")}
        </button>
      )}
      {err && <span className="text-[12px] text-destructive">{err}</span>}
    </div>
  );
}
