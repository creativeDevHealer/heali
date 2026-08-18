"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Plus, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ThreeDotsMenu } from "@/components/shared/three-dots-menu";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  localisedPackage,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";

const GRADIENTS: Record<string, string> = {
  teal: "from-[#21544E] to-[#2d7a6f]",
  green: "from-[#166534] to-[#22c55e]",
  purple: "from-[#581c87] to-[#a855f7]",
  orange: "from-[#9a3412] to-[#f97316]",
};
const THEMES = Object.keys(GRADIENTS);

/**
 * A package carries both languages: the Hebrew fields are what the editor
 * writes back, and `displayName` / `displayDescription` are what this admin
 * reads — the English values when they exist, the Hebrew ones otherwise.
 */
interface Pkg {
  id: string;
  name: string;
  description: string;
  nameEn: string;
  descriptionEn: string;
  displayName: string;
  displayDescription: string;
  numTreatments: number;
  pricePerTreatment: number;
  gradientTheme: string;
  domainIds: string[];
}

export default function AdminPackagesPage() {
  const t = useTranslations("admin");
  const tc = useTranslations("common");
  const locale = useLocale() as Locale;
  const [showModal, setShowModal] = useState(false);
  // Holds the package being edited; null means the modal is in "create" mode.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  // Optional English copy — empty means the Hebrew above is shown to everyone.
  const [nameEn, setNameEn] = useState("");
  const [descEn, setDescEn] = useState("");
  const [num, setNum] = useState("5");
  const [price, setPrice] = useState("100");
  const [theme, setTheme] = useState("teal");
  // T78 — the treatment types this package unlocks for the patient who buys it.
  const [domainIds, setDomainIds] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const resetForm = () => {
    setName(""); setDesc(""); setNum("5"); setPrice("100"); setTheme("teal");
    setNameEn(""); setDescEn("");
    setDomainIds([]);
    setEditingId(null);
  };

  const openCreate = () => { resetForm(); setShowModal(true); };

  const openEdit = (pkg: Pkg) => {
    setEditingId(pkg.id);
    // The form edits the stored values, never the resolved display ones —
    // otherwise editing in English would overwrite the Hebrew name.
    setName(pkg.name);
    setDesc(pkg.description);
    setNameEn(pkg.nameEn);
    setDescEn(pkg.descriptionEn);
    setNum(String(pkg.numTreatments));
    setPrice(String(pkg.pricePerTreatment));
    setTheme(pkg.gradientTheme);
    setDomainIds(pkg.domainIds);
    setShowModal(true);
  };

  const { data: packages = [], isLoading, isError, refetch } = useQuery({
    // Names are resolved per locale, so the cache entry belongs to the locale
    // it was fetched in.
    queryKey: ["admin-packages", locale],
    queryFn: async (): Promise<Pkg[]> => {
      const supabase = createClient();
      const { data } = await supabase.from("treatment_packages").select("*").order("created_at", { ascending: false });
      return (data ?? []).map((p) => {
        const display = localisedPackage(p, locale);
        return {
          id: p.id,
          name: p.name,
          description: p.description ?? "",
          nameEn: p.name_en ?? "",
          descriptionEn: p.description_en ?? "",
          displayName: display.name,
          displayDescription: display.description,
          numTreatments: p.num_treatments,
          pricePerTreatment: Number(p.price_per_treatment), gradientTheme: p.gradient_theme,
          domainIds: (p.domain_ids as string[]) ?? [],
        };
      });
    },
  });

  // T78 — the picker lists every treatment type defined in the system.
  const { data: domains = [] } = useQuery({
    queryKey: ["treatment-domains", locale],
    queryFn: async (): Promise<{ id: string; name: string }[]> => {
      const supabase = createClient();
      // Ordered by the Hebrew name so the list keeps a stable order in both
      // languages; only the label follows the locale.
      const { data } = await supabase.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).order("name");
      return (data ?? []).map((d) => ({ id: d.id as string, name: localisedName(d, locale) }));
    },
  });

  const handleSave = async () => {
    if (!name.trim()) { toast.error(t("packages.errorNameRequired")); return; }
    setIsSaving(true);
    const supabase = createClient();
    const payload = {
      name,
      description: desc || null,
      // Null, not an empty string — that is what every read treats as
      // "not translated yet" and falls back to Hebrew for.
      name_en: nameEn.trim() || null,
      description_en: descEn.trim() || null,
      num_treatments: Number(num) || 5,
      price_per_treatment: price,
      gradient_theme: theme,
      domain_ids: domainIds,
    };
    const { error } = editingId
      ? await supabase.from("treatment_packages").update(payload).eq("id", editingId)
      : await supabase.from("treatment_packages").insert(payload);

    if (error) {
      toast.error(editingId ? t("packages.errorUpdate") : t("packages.errorCreate"));
    } else {
      toast.success(editingId ? t("packages.toastUpdated") : t("packages.toastCreated"));
      setShowModal(false);
      resetForm();
      void refetch();
    }
    setIsSaving(false);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const supabase = createClient();
    await supabase.from("treatment_packages").delete().eq("id", deleteTarget);
    toast.success(t("packages.toastDeleted")); setDeleteTarget(null); void refetch();
  };

  if (isLoading) return <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  if (isError)
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("packages.loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
      </div>
    );

  const totalPackages = packages.length;
  const totalTreatments = packages.reduce((s, p) => s + p.numTreatments, 0);
  const avgPrice = packages.length > 0 ? Math.round(packages.reduce((s, p) => s + p.pricePerTreatment, 0) / packages.length) : 0;

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-[28px] md:text-[36px] font-bold text-black">{t("packages.title")}</h1>
        <Button onClick={openCreate} className="bg-accent text-black"><Plus className="size-4 me-1" /> {t("packages.addNew")}</Button>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <div className="rounded-[12px] border border-border bg-white p-4 text-center">
          <p className="text-[13px] text-muted-foreground">{t("packages.statTotal")}</p>
          <p className="text-[24px] font-bold text-black">{totalPackages}</p>
        </div>
        <div className="rounded-[12px] border border-border bg-white p-4 text-center">
          <p className="text-[13px] text-muted-foreground">{t("packages.statTotalSessions")}</p>
          <p className="text-[24px] font-bold text-black">{totalTreatments}</p>
        </div>
        <div className="rounded-[12px] border border-border bg-white p-4 text-center">
          <p className="text-[13px] text-muted-foreground">{t("packages.statAvgPrice")}</p>
          <p className="text-[24px] font-bold text-black">₪{avgPrice}</p>
        </div>
        <div className="rounded-[12px] border border-border bg-white p-4 text-center">
          <p className="text-[13px] text-muted-foreground">{t("packages.statSold")}</p>
          <p className="text-[24px] font-bold text-black">0</p>
        </div>
      </div>

      {packages.length === 0 ? (
        <p className="text-center text-muted-foreground py-20">{t("packages.empty")}</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {packages.map((pkg) => (
            <div key={pkg.id} className={`rounded-[20px] bg-gradient-to-br ${GRADIENTS[pkg.gradientTheme] ?? GRADIENTS.teal} p-6 text-white shadow-lg relative`}>
              <div className="absolute top-3 left-3">
                <ThreeDotsMenu className="text-white" items={[
                  { label: t("packages.editPackage"), onClick: () => openEdit(pkg) },
                  { label: t("packages.deletePackage"), onClick: () => setDeleteTarget(pkg.id), destructive: true },
                ]} />
              </div>
              <div className="size-[40px] rounded-[10px] bg-white/20 flex items-center justify-center mb-3"><span className="text-[18px]">✦</span></div>
              <h3 className="text-[18px] font-bold mb-1">{pkg.displayName}</h3>
              <p className="text-[13px] text-white/80 mb-3 line-clamp-2">{pkg.displayDescription}</p>
              <p className="text-[22px] font-bold">₪{pkg.pricePerTreatment} <span className="text-[13px] font-normal text-white/70">{t("packages.perSession")}</span></p>
              <p className="text-[13px] text-white/70">{t("packages.sessionsCount", { count: pkg.numTreatments })}</p>
            </div>
          ))}
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-[500px] rounded-[16px] bg-white p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[22px] font-bold text-black">
                {editingId ? t("packages.editPackage") : t("packages.newPackage")}
              </h2>
              <button onClick={() => { setShowModal(false); resetForm(); }}><X className="size-5 text-muted-foreground" /></button>
            </div>
            <div className="flex flex-col gap-4">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("packages.packageName")} />
              <textarea value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={t("packages.packageDescription")} className="min-h-[80px] rounded-[10px] border border-border-input px-3 py-2 text-[14px] resize-none" />
              {/* Optional English copy, same rule as the taxonomy on
                  /admin/categories: empty falls back to the Hebrew above. */}
              <div className="flex flex-col gap-2">
                <Input
                  value={nameEn}
                  onChange={(e) => setNameEn(e.target.value)}
                  placeholder={t("packages.packageNameEn")}
                  dir="ltr"
                />
                <textarea
                  value={descEn}
                  onChange={(e) => setDescEn(e.target.value)}
                  placeholder={t("packages.packageDescriptionEn")}
                  dir="ltr"
                  className="min-h-[80px] rounded-[10px] border border-border-input px-3 py-2 text-[14px] resize-none"
                />
                <p className="text-[13px] text-muted-foreground">{t("packages.englishHint")}</p>
              </div>
              <Input value={num} onChange={(e) => setNum(e.target.value)} placeholder={t("packages.sessionCountPlaceholder")} type="number" />
              <Input value={price} onChange={(e) => setPrice(e.target.value)} placeholder={t("packages.pricePerTreatment")} type="number" />
              {/* T78 — total is derived, never entered, so the two can't disagree */}
              <p className="text-[14px] tabular-nums text-muted-foreground">
                {t("packages.totalForPackage", {
                  amount: (Number(num) || 0) * (Number(price) || 0),
                })}
              </p>
              <div className="flex flex-col gap-1.5">
                <label className="text-[14px] text-black">{t("packages.domainsLabel")}</label>
                <p className="text-[13px] text-muted-foreground">{t("packages.domainsHelp")}</p>
                <div className="max-h-[160px] overflow-auto rounded-[10px] border border-border-input">
                  {domains.map((d) => (
                    <label key={d.id} className="flex items-center gap-2 border-b border-border px-3 py-2 last:border-0 text-[14px]">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        checked={domainIds.includes(d.id)}
                        onChange={() =>
                          setDomainIds((prev) =>
                            prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id]
                          )
                        }
                      />
                      {d.name}
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[14px] text-black">{t("packages.themeLabel")}</label>
                <div className="flex gap-2">
                  {/* Not named `t` — that would shadow the translator in scope. */}
                  {THEMES.map((swatch) => (
                    <button key={swatch} onClick={() => setTheme(swatch)}
                      className={`size-[36px] rounded-full bg-gradient-to-br ${GRADIENTS[swatch]} border-2 ${theme === swatch ? "border-black" : "border-transparent"}`} />
                  ))}
                </div>
              </div>
              <Button onClick={handleSave} disabled={isSaving} className="bg-accent text-black">
                {isSaving ? <Spinner size="sm" /> : editingId ? t("settings.saveChanges") : t("packages.create")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <ConfirmDialog open onOpenChange={() => setDeleteTarget(null)} title={t("packages.deletePackage")} description={t("packages.deleteConfirm")} confirmLabel={tc("delete")} onConfirm={handleDelete} destructive />
      )}
    </div>
  );
}
