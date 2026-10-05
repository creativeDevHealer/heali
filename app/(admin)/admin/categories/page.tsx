"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Check, Plus, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ThreeDotsMenu } from "@/components/shared/three-dots-menu";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  fetchTaxonomy,
  fetchDomainOptions,
  approveTaxonomyEntry,
  renameTaxonomyEntry,
  deleteTaxonomyEntry,
  deactivateTaxonomyEntry,
  createTaxonomyEntry,
  type TaxonomyRow,
  type TaxonomyKind,
} from "./actions";

const FILTER_KEYS = ["all", "pending", "domain", "specialty", "articleCategory"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

/**
 * Categories — therapist note T79.
 *
 * One table over treatment types and specialties, including the free-text
 * entries therapists propose during onboarding, which arrive as "pending
 * approval" and are approved, renamed or removed from here.
 */
export default function AdminCategoriesPage() {
  const t = useTranslations("admin");
  const tc = useTranslations("common");
  const ts = useTranslations("sharedUi");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [showCreate, setShowCreate] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TaxonomyRow | null>(null);
  const [editTarget, setEditTarget] = useState<TaxonomyRow | null>(null);
  const [editName, setEditName] = useState("");
  const [editNameEn, setEditNameEn] = useState("");

  const [newKind, setNewKind] = useState<TaxonomyKind>("domain");
  const [newName, setNewName] = useState("");
  const [newNameEn, setNewNameEn] = useState("");
  const [newDomainId, setNewDomainId] = useState("");

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["admin-taxonomy"],
    queryFn: fetchTaxonomy,
  });
  const { data: domainOptions = [] } = useQuery({
    queryKey: ["admin-domain-options"],
    queryFn: fetchDomainOptions,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-taxonomy"] });
    queryClient.invalidateQueries({ queryKey: ["admin-domain-options"] });
  };

  const run = (label: string) => ({
    onSuccess: (result: { success: boolean; error?: string }) => {
      if (result.success) {
        toast.success(label);
        refresh();
      } else toast.error(result.error ?? tc("error"));
    },
  });

  const { mutate: approve } = useMutation({
    mutationFn: (row: TaxonomyRow) => approveTaxonomyEntry(row.kind, row.id),
    ...run(t("categories.toastApproved")),
  });
  const { mutate: deactivate } = useMutation({
    mutationFn: (row: TaxonomyRow) => deactivateTaxonomyEntry(row.kind, row.id),
    ...run(t("categories.toastDeactivated")),
  });
  const { mutate: rename } = useMutation({
    mutationFn: () =>
      renameTaxonomyEntry(editTarget!.kind, editTarget!.id, editName, editNameEn),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("categories.toastRenamed"));
        setEditTarget(null);
        refresh();
      } else toast.error(result.error ?? tc("error"));
    },
  });
  const { mutate: remove } = useMutation({
    mutationFn: () => deleteTaxonomyEntry(deleteTarget!.kind, deleteTarget!.id),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("categories.toastDeleted"));
        refresh();
      } else toast.error(result.error ?? tc("error"));
      setDeleteTarget(null);
    },
  });
  const { mutate: create, isPending: isCreating } = useMutation({
    mutationFn: () =>
      createTaxonomyEntry({
        kind: newKind,
        name: newName,
        nameEn: newNameEn,
        domainId: newDomainId || undefined,
      }),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("categories.toastCreated"));
        setShowCreate(false);
        setNewName("");
        setNewNameEn("");
        setNewDomainId("");
        refresh();
      } else toast.error(result.error ?? tc("error"));
    },
  });

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter === "pending" && row.approved) return false;
      if (filter === "domain" && row.kind !== "domain") return false;
      if (filter === "specialty" && row.kind !== "specialty") return false;
      if (filter === "articleCategory" && row.kind !== "articleCategory") return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        // An admin searching in English should find the row by its English name.
        (row.nameEn ?? "").toLowerCase().includes(q) ||
        (row.parentName ?? "").toLowerCase().includes(q) ||
        row.addedBy.toLowerCase().includes(q)
      );
    });
  }, [rows, filter, search]);

  const pendingCount = rows.filter((r) => !r.approved).length;

  const kindLabels: Record<TaxonomyKind, string> = {
    domain: t("categories.kindDomain"),
    specialty: t("categories.kindSpecialty"),
    articleCategory: t("categories.kindArticleCategory"),
  };
  const filterLabels: Record<FilterKey, string> = {
    all: tc("all"),
    pending: ts("statusPendingApproval"),
    domain: t("categories.filterDomains"),
    specialty: t("categories.filterSpecialties"),
    articleCategory: t("categories.filterArticleCategories"),
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-bold text-black md:text-[36px]">
          {t("categories.pageTitle")}
        </h1>
        <Button onClick={() => setShowCreate(true)} className="bg-accent text-black">
          <Plus className="size-4 me-1" />
          {t("categories.add")}
        </Button>
      </div>
      <p className="mb-6 text-[14px] text-muted-foreground">
        {t("categories.intro")}
        {pendingCount > 0 && (
          <strong className="text-black">
            {" "}
            {t("categories.pendingNow", { count: pendingCount })}
          </strong>
        )}
      </p>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[240px] flex-1 max-w-[360px]">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("categories.searchPlaceholder")}
            className="ps-9"
          />
        </div>
        {FILTER_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            aria-pressed={filter === key}
            className={cn(
              "rounded-full border px-4 py-1.5 text-[14px] transition-colors",
              filter === key
                ? "border-primary bg-primary text-white"
                : "border-border-input bg-white text-foreground hover:border-primary/40"
            )}
          >
            {filterLabels[key]}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-[12px] border border-border bg-white py-12 text-center text-muted-foreground">
          {t("categories.empty")}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[12px] border border-border bg-white">
          <table className="w-full min-w-[820px] text-[14px]">
            <thead>
              <tr className="border-b border-border text-[13px] text-muted-foreground">
                <th className="px-4 py-3 text-start font-medium">{t("categories.nameLabel")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("categories.colNameEn")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("categories.kindLabel")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("categories.parentLabel")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("categories.statusLabel")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("categories.addedByLabel")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("categories.dateLabel")}</th>
                <th className="px-4 py-3 w-[140px]" />
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={`${row.kind}-${row.id}`} className="border-b border-border/50 last:border-0">
                  <td className="px-4 py-3 font-medium text-black">{row.name}</td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {row.nameEn ?? (
                      <span className="text-[13px] italic">{t("categories.notTranslated")}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{kindLabels[row.kind]}</td>
                  <td className="px-4 py-3 text-muted-foreground">{row.parentName ?? "—"}</td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                        row.approved
                          ? "bg-[#e0ffed] text-[#0d8a27]"
                          : "bg-[#fff4d6] text-[#8a5d00]"
                      )}
                    >
                      {row.approved ? ts("statusApproved") : ts("statusPendingApproval")}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{row.addedBy}</td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">
                    {new Date(row.createdAt).toLocaleDateString(
                      locale === "he" ? "he-IL" : "en-GB"
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      {!row.approved && (
                        <button
                          type="button"
                          onClick={() => approve(row)}
                          className="flex items-center gap-1 text-[13px] text-primary hover:underline"
                        >
                          <Check className="size-3.5" />
                          {t("approve")}
                        </button>
                      )}
                      <ThreeDotsMenu
                        items={[
                          {
                            label: t("categories.editName"),
                            onClick: () => {
                              setEditTarget(row);
                              setEditName(row.name);
                              setEditNameEn(row.nameEn ?? "");
                            },
                          },
                          // Article categories have no active flag to clear, so
                          // deactivating is not offered for them.
                          ...(row.approved && row.kind !== "articleCategory"
                            ? [{ label: t("categories.deactivate"), onClick: () => deactivate(row) }]
                            : []),
                          {
                            label: tc("delete"),
                            onClick: () => setDeleteTarget(row),
                            destructive: true,
                          },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-[460px] rounded-[16px] bg-white p-6">
            <h2 className="mb-4 text-[22px] font-bold text-black">{t("categories.addTitle")}</h2>
            <div className="flex flex-col gap-4">
              <select
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as TaxonomyKind)}
                aria-label={t("categories.kindLabel")}
                className="h-12 rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
              >
                <option value="domain">{kindLabels.domain}</option>
                <option value="specialty">{kindLabels.specialty}</option>
                <option value="articleCategory">{kindLabels.articleCategory}</option>
              </select>
              {newKind === "specialty" && (
                <select
                  value={newDomainId}
                  onChange={(e) => setNewDomainId(e.target.value)}
                  aria-label={t("categories.kindDomain")}
                  className="h-12 rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
                >
                  <option value="">{t("categories.selectDomainPlaceholder")}</option>
                  {domainOptions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              )}
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t("categories.nameHebrew")}
              />
              <div>
                <Input
                  value={newNameEn}
                  onChange={(e) => setNewNameEn(e.target.value)}
                  placeholder={t("categories.nameEnglish")}
                  dir="ltr"
                />
                <p className="mt-1 text-[13px] text-muted-foreground">
                  {t("categories.nameEnglishHint")}
                </p>
              </div>
              <div className="flex gap-3">
                <Button
                  onClick={() => create()}
                  disabled={isCreating || !newName.trim()}
                  className="bg-accent text-black"
                >
                  {t("categories.add")}
                </Button>
                <Button
                  variant="secondary"
                  className="bg-[#f4f7f7]"
                  onClick={() => setShowCreate(false)}
                >
                  {tc("cancel")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-[460px] rounded-[16px] bg-white p-6">
            <h2 className="mb-4 text-[22px] font-bold text-black">
              {t("categories.editTitle", { kind: kindLabels[editTarget.kind] })}
            </h2>
            <div className="flex flex-col gap-4">
              <Input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder={t("categories.nameHebrew")}
              />
              <div>
                <Input
                  value={editNameEn}
                  onChange={(e) => setEditNameEn(e.target.value)}
                  placeholder={t("categories.nameEnglish")}
                  dir="ltr"
                />
                <p className="mt-1 text-[13px] text-muted-foreground">
                  {t("categories.nameEnglishHint")}
                </p>
              </div>
              <div className="flex gap-3">
                <Button onClick={() => rename()} className="bg-accent text-black">
                  {tc("save")}
                </Button>
                <Button
                  variant="secondary"
                  className="bg-[#f4f7f7]"
                  onClick={() => setEditTarget(null)}
                >
                  {tc("cancel")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <ConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setDeleteTarget(null);
          }}
          title={t("categories.deleteTitle", { kind: kindLabels[deleteTarget.kind] })}
          description={t("categories.deleteDescription", { name: deleteTarget.name })}
          confirmLabel={tc("delete")}
          destructive
          onConfirm={() => remove()}
        />
      )}
    </div>
  );
}
