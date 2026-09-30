"use client";

import { useMemo, useState } from "react";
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
import { fetchPackageSales } from "./actions";
import { minSessionsOf } from "@/app/(public)/packages/constants";

const GRADIENTS: Record<string, string> = {
  teal: "from-[#21544E] to-[#2d7a6f]",
  green: "from-[#166534] to-[#22c55e]",
  purple: "from-[#581c87] to-[#a855f7]",
  orange: "from-[#9a3412] to-[#f97316]",
};
const THEMES = Object.keys(GRADIENTS);

/**
 * Who a package can be redeemed with (client, 2026-09-11 and 2026-09-14):
 *  - all        — Heali All, any therapist in the packages model;
 *  - specialist — only therapists in the chosen treatment types / specialties;
 *  - choice     — the buyer picks the field at checkout (the Starter package).
 */
type Scope = "all" | "specialist" | "choice";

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
  /** The fewest sessions a buyer may choose (client notes 2026-09-28 §2). */
  minSessions: number;
  /** False until the 2026-10 packages migration has run on this database. */
  hasMinColumn: boolean;
  pricePerTreatment: number;
  gradientTheme: string;
  domainIds: string[];
  specialtyIds: string[];
  /** False until the specialty migration has run on this database. */
  hasSpecialtyColumn: boolean;
  /** The buyer picks the field at checkout (client, 2026-09-14). */
  buyerChoosesScope: boolean;
  /** False until the package-choice migration has run on this database. */
  hasChoiceColumn: boolean;
}

export default function AdminPackagesPage() {
  const t = useTranslations("admin");
  const tPanel = useTranslations("adminPanel.packages");
  const tPlus = useTranslations("packagesPlus");
  const tc = useTranslations("common");
  const tContent = useTranslations("contentPlus.packages");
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
  // The minimum number of sessions a buyer can choose (2026-09-28 §2).
  const [num, setNum] = useState("5");
  const [price, setPrice] = useState("100");
  const [theme, setTheme] = useState("teal");
  // T78 — the treatment types this package unlocks for the patient who buys it.
  const [domainIds, setDomainIds] = useState<string[]>([]);
  // Admin requirements 2026-09 — optionally narrowed to specific specialties.
  const [specialtyIds, setSpecialtyIds] = useState<string[]>([]);
  const [scope, setScope] = useState<Scope>("all");
  const [isSaving, setIsSaving] = useState(false);

  const resetForm = () => {
    setName(""); setDesc(""); setNum("5"); setPrice("250"); setTheme("teal");
    setNameEn(""); setDescEn("");
    setDomainIds([]);
    setSpecialtyIds([]);
    setScope("all");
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
    setNum(String(pkg.minSessions));
    setPrice(String(pkg.pricePerTreatment));
    setTheme(pkg.gradientTheme);
    setDomainIds(pkg.domainIds);
    setSpecialtyIds(pkg.specialtyIds);
    setScope(
      pkg.buyerChoosesScope
        ? "choice"
        : pkg.domainIds.length + pkg.specialtyIds.length > 0
          ? "specialist"
          : "all"
    );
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
          minSessions: minSessionsOf(p),
          hasMinColumn: "min_sessions" in p,
          pricePerTreatment: Number(p.price_per_treatment), gradientTheme: p.gradient_theme,
          domainIds: (p.domain_ids as string[]) ?? [],
          specialtyIds: (p.specialty_ids as string[] | undefined) ?? [],
          hasSpecialtyColumn: "specialty_ids" in p,
          buyerChoosesScope: Boolean(p.buyer_chooses_scope),
          hasChoiceColumn: "buyer_chooses_scope" in p,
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

  const { data: specialties = [] } = useQuery({
    queryKey: ["active-specialties", locale],
    queryFn: async (): Promise<{ id: string; name: string; domainId: string }[]> => {
      const supabase = createClient();
      const { data } = await supabase
        .from("specialties")
        .select("id, name, name_en, domain_id")
        .eq("is_active", true)
        .order("name");
      return (data ?? []).map((s) => ({
        id: s.id as string,
        name: localisedName(s, locale),
        domainId: s.domain_id as string,
      }));
    },
  });

  // Admin requirements 2026-09 — which package sells most, least, and in total.
  const { data: sales = [] } = useQuery({
    queryKey: ["admin-package-sales"],
    queryFn: fetchPackageSales,
  });
  const salesById = useMemo(() => new Map(sales.map((s) => [s.packageId, s])), [sales]);
  const soldOf = (id: string) => {
    const s = salesById.get(id);
    return s ? s.purchases + s.gifts : 0;
  };
  // Specialties are the narrower limit, so they name a specialist package when set.
  const scopeNames = (pkg: Pkg) =>
    (pkg.specialtyIds.length > 0
      ? pkg.specialtyIds.map((id) => specialties.find((s) => s.id === id)?.name)
      : pkg.domainIds.map((id) => domains.find((d) => d.id === id)?.name)
    )
      .filter(Boolean)
      .join(", ") || "—";
  const scopeBadge = (pkg: Pkg) =>
    pkg.buyerChoosesScope
      ? tPanel("scopeChoiceBadge")
      : pkg.domainIds.length + pkg.specialtyIds.length === 0
        ? tPanel("scopeAllBadge")
        : tPanel("scopeSpecialistBadge", { names: scopeNames(pkg) });

  // Specialties are offered for the chosen treatment types, or all of them
  // when the package isn't limited by type.
  const specialtyOptions = useMemo(
    () => (domainIds.length === 0 ? specialties : specialties.filter((s) => domainIds.includes(s.domainId))),
    [specialties, domainIds]
  );

  const supportsSpecialties = packages.length === 0 || packages.some((p) => p.hasSpecialtyColumn);
  const supportsChoice = packages.length === 0 || packages.some((p) => p.hasChoiceColumn);
  const supportsMinSessions = packages.length === 0 || packages.some((p) => p.hasMinColumn);
  const scopeOptions: Scope[] = supportsChoice ? ["all", "specialist", "choice"] : ["all", "specialist"];
  const scopeText: Record<Scope, { label: string; help: string }> = {
    all: { label: tPanel("scopeAll"), help: tPanel("scopeAllHelp") },
    specialist: { label: tPanel("scopeSpecialist"), help: tPanel("scopeSpecialistHelp") },
    choice: { label: tPanel("scopeChoice"), help: tPanel("scopeChoiceHelp") },
  };

  const handleSave = async () => {
    if (!name.trim()) { toast.error(t("packages.errorNameRequired")); return; }
    // Client notes 2026-09-28 §2 — this is the MINIMUM: the buyer chooses any
    // count from here up at checkout. (It replaces 2026-09-14's "no minimum,
    // checkout sells exactly this number"; the newer notes win.)
    const sessions = Number(num);
    if (!Number.isInteger(sessions) || sessions < 1) {
      toast.error(tPanel("errorSessions"));
      return;
    }
    // A specialty that no longer belongs to a chosen type would be unreachable.
    // Only a specialist package carries limits of its own: Heali All has none,
    // and a "customer chooses" package takes the buyer's pick at checkout.
    const keptSpecialties =
      scope === "specialist" ? specialtyIds.filter((id) => specialtyOptions.some((s) => s.id === id)) : [];
    const keptDomains = scope === "specialist" ? domainIds : [];
    // With nothing chosen a "specialist" package would be open to everyone —
    // that is Heali All, and has to be chosen as such.
    if (scope === "specialist" && keptDomains.length === 0 && keptSpecialties.length === 0) {
      toast.error(tPanel("errorSpecialistTarget"));
      return;
    }
    setIsSaving(true);
    const supabase = createClient();
    const payload = {
      name,
      description: desc || null,
      // Null, not an empty string — that is what every read treats as
      // "not translated yet" and falls back to Hebrew for.
      name_en: nameEn.trim() || null,
      description_en: descEn.trim() || null,
      // The headline size stays equal to the minimum — the cards and the
      // homepage teaser read it as "from N sessions".
      num_treatments: sessions,
      ...(supportsMinSessions ? { min_sessions: sessions } : {}),
      price_per_treatment: price,
      gradient_theme: theme,
      domain_ids: keptDomains,
      // Only sent once the columns exist, so saving keeps working on a
      // database the migrations haven't reached yet.
      ...(supportsSpecialties ? { specialty_ids: keptSpecialties } : {}),
      ...(supportsChoice ? { buyer_chooses_scope: scope === "choice" } : {}),
    };
    // `select` on both: an update RLS refuses, or one whose row is gone,
    // matches nothing and reports no error — it must not read as saved.
    const { data: saved, error } = editingId
      ? await supabase.from("treatment_packages").update(payload).eq("id", editingId).select("id")
      : await supabase.from("treatment_packages").insert(payload).select("id");

    if (error || !saved || saved.length === 0) {
      if (error) console.error("[admin packages] save failed:", error);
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
    // `select` so a delete that matched nothing (already gone, or refused by
    // RLS, which reports no error) is caught instead of toasted as a success.
    const { data: deleted, error } = await supabase
      .from("treatment_packages")
      .delete()
      .eq("id", deleteTarget)
      .select("id");
    setDeleteTarget(null);
    if (error || !deleted || deleted.length === 0) {
      if (error) console.error("[admin packages] delete failed:", error);
      toast.error(tContent("deleteFailed"));
      return;
    }
    toast.success(t("packages.toastDeleted"));
    void refetch();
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
  const totalSold = sales.reduce((s, p) => s + p.purchases + p.gifts, 0);
  const ranked = [...packages].sort((a, b) => soldOf(b.id) - soldOf(a.id));
  const most = totalSold > 0 ? ranked[0] : null;
  const least = totalSold > 0 ? ranked[ranked.length - 1] : null;

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-[28px] md:text-[36px] font-bold text-black">{t("packages.title")}</h1>
        <Button onClick={openCreate} className="bg-accent text-black"><Plus className="size-4 me-1" /> {t("packages.addNew")}</Button>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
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
          {/* Was hard-coded to 0 — now purchases plus gifts. */}
          <p className="text-[24px] font-bold text-black">{totalSold}</p>
        </div>
      </div>

      {/* Package analytics */}
      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-[12px] border border-border bg-white p-4">
          <p className="text-[13px] text-muted-foreground">{tPanel("mostPurchased")}</p>
          <p className="text-[18px] font-semibold text-black">
            {most ? `${most.displayName} · ${tPanel("soldTimes", { count: soldOf(most.id) })}` : tPanel("noSales")}
          </p>
        </div>
        <div className="rounded-[12px] border border-border bg-white p-4">
          <p className="text-[13px] text-muted-foreground">{tPanel("leastPurchased")}</p>
          <p className="text-[18px] font-semibold text-black">
            {least ? `${least.displayName} · ${tPanel("soldTimes", { count: soldOf(least.id) })}` : tPanel("noSales")}
          </p>
        </div>
      </div>

      {packages.length === 0 ? (
        <p className="text-center text-muted-foreground py-20">{t("packages.empty")}</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {packages.map((pkg) => {
            const s = salesById.get(pkg.id);
            return (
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
                <p className="text-[13px] text-white/70">{tPlus("fromSessions", { count: pkg.minSessions })}</p>
                <p className="mt-2 inline-block rounded-full bg-white/20 px-2.5 py-0.5 text-[12px]">{scopeBadge(pkg)}</p>
                <p className="mt-2 text-[13px] text-white/90">
                  {tPanel("soldTimes", { count: s ? s.purchases + s.gifts : 0 })}
                  {s && s.gifts > 0 ? ` · ${tPanel("gifts", { count: s.gifts })}` : ""}
                </p>
              </div>
            );
          })}
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-[560px] max-h-[90vh] overflow-y-auto rounded-[16px] bg-white p-6">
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
              {/* Client notes 2026-09-28 §2 — the minimum; the buyer chooses
                  any count from it up at checkout. */}
              <div className="flex flex-col gap-1">
                <label htmlFor="pkgMinSessions" className="text-[14px] text-black">{tPlus("minSessionsLabel")}</label>
                <Input id="pkgMinSessions" value={num} onChange={(e) => setNum(e.target.value)} placeholder={t("packages.sessionCountPlaceholder")} type="number" min={1} step={1} />
                <p className="text-[13px] text-muted-foreground">{tPlus("minSessionsHelp")}</p>
              </div>
              <Input value={price} onChange={(e) => setPrice(e.target.value)} placeholder={t("packages.pricePerTreatment")} type="number" />
              {/* T78 — total is derived, never entered, so the two can't disagree */}
              <p className="text-[14px] tabular-nums text-muted-foreground">
                {tPlus("minimumTotal", {
                  amount: (Number(num) || 0) * (Number(price) || 0),
                })}
              </p>

              {/* Client, 2026-09-11 / 2026-09-14 — Heali All, a specialist
                  package only therapists in its field can redeem, or a package
                  whose field the buyer picks at checkout. */}
              <div className="flex flex-col gap-2">
                <span className="text-[14px] text-black">{tPanel("scopeLabel")}</span>
                <div className={`grid gap-2 ${scopeOptions.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
                  {scopeOptions.map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={scope === option}
                      onClick={() => setScope(option)}
                      className={`rounded-[10px] border px-3 py-2.5 text-start transition-colors ${
                        scope === option ? "border-primary bg-primary/5" : "border-border-input hover:bg-[#f4f7f7]"
                      }`}
                    >
                      <span className="block text-[14px] font-medium text-black">{scopeText[option].label}</span>
                      <span className="block text-[12px] text-muted-foreground">{scopeText[option].help}</span>
                    </button>
                  ))}
                </div>
              </div>

              {scope === "specialist" && (
                <>
                  <CheckList
                    label={t("packages.domainsLabel")}
                    help={tPanel("domainsHelpSpecialist")}
                    options={domains}
                    selected={domainIds}
                    onChange={setDomainIds}
                    selectAllLabel={tPanel("selectAll")}
                    clearLabel={tPanel("clearAll")}
                  />

                  {supportsSpecialties && (
                    <CheckList
                      label={tPanel("specialtiesLabel")}
                      help={tPanel("specialtiesHelp")}
                      options={specialtyOptions}
                      selected={specialtyIds}
                      onChange={setSpecialtyIds}
                      selectAllLabel={tPanel("selectAll")}
                      clearLabel={tPanel("clearAll")}
                    />
                  )}
                </>
              )}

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

/**
 * A checkbox list with "select all" / "clear" — admin requirements 2026-09.
 * Selecting nothing means "no limit", which the help text under the label says.
 */
function CheckList({
  label,
  help,
  options,
  selected,
  onChange,
  selectAllLabel,
  clearLabel,
}: {
  label: string;
  help: string;
  options: { id: string; name: string }[];
  selected: string[];
  onChange: (ids: string[]) => void;
  selectAllLabel: string;
  clearLabel: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[14px] text-black">{label}</label>
        <div className="flex gap-3 text-[13px]">
          <button type="button" className="text-primary hover:underline" onClick={() => onChange(options.map((o) => o.id))}>
            {selectAllLabel}
          </button>
          <button type="button" className="text-muted-foreground hover:underline" onClick={() => onChange([])}>
            {clearLabel}
          </button>
        </div>
      </div>
      <p className="text-[13px] text-muted-foreground">{help}</p>
      <div className="max-h-[160px] overflow-auto rounded-[10px] border border-border-input">
        {options.map((o) => (
          <label key={o.id} className="flex items-center gap-2 border-b border-border px-3 py-2 last:border-0 text-[14px]">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={selected.includes(o.id)}
              onChange={() =>
                onChange(selected.includes(o.id) ? selected.filter((x) => x !== o.id) : [...selected, o.id])
              }
            />
            {o.name}
          </label>
        ))}
      </div>
    </div>
  );
}
