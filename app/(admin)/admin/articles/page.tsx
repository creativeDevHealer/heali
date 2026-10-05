"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import { Search, Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { ThreeDotsMenu } from "@/components/shared/three-dots-menu";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import {
  ArticleFormDialog,
  EMPTY_ARTICLE_FORM,
  type ArticleFormValues,
} from "@/components/shared/article-form-dialog";
import { toast } from "sonner";
import type { Locale } from "@/i18n/request";
import { stripHtmlToText } from "@/lib/utils/html-sanitize";
import {
  fetchAdminArticles,
  adminCreateArticle,
  adminUpdateArticle,
  approveArticle,
  rejectArticle,
  adminDeleteArticle,
  type AdminArticle,
  type AdminArticleInput,
  type AdminArticlesData,
} from "./actions";

const QUERY_KEY = ["admin-articles"] as const;

type FormState = { mode: "create" } | { mode: "edit"; article: AdminArticle };

/** Waiting on this screen: a new article, or an edit to a live one. */
const needsDecision = (a: AdminArticle) => a.status === "submitted" || Boolean(a.pendingRevision);

function toInput(values: ArticleFormValues): AdminArticleInput {
  return {
    title: values.title,
    content: values.content,
    categoryId: values.categoryId,
    practitionerId: values.practitionerId,
    backgroundImageUrl: values.backgroundImageUrl || null,
  };
}

export default function AdminArticlesPage() {
  const t = useTranslations("admin.articles");
  const tPlus = useTranslations("contentPlus.articles");
  const tCommon = useTranslations("common");
  const locale = useLocale() as Locale;
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<FormState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminArticle | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    // Category names are resolved per locale.
    queryKey: [...QUERY_KEY, locale],
    queryFn: fetchAdminArticles,
  });
  const key = [...QUERY_KEY, locale];

  const articles = data?.articles ?? [];
  const categories = data?.categories ?? [];
  const practitioners = data?.practitioners ?? [];
  const categoryName = (id: string) => categories.find((c) => c.id === id)?.name ?? "";

  // ── Optimistic cache helpers ─────────────────────────────────────────────
  const patchArticles = async (patch: (list: AdminArticle[]) => AdminArticle[]) => {
    await queryClient.cancelQueries({ queryKey: key });
    const previous = queryClient.getQueryData<AdminArticlesData>(key);
    queryClient.setQueryData<AdminArticlesData>(key, (old) => (old ? { ...old, articles: patch(old.articles) } : old));
    return { previous };
  };
  const patchOne = (id: string, patch: (a: AdminArticle) => AdminArticle) =>
    patchArticles((list) => list.map((a) => (a.id === id ? patch(a) : a)));
  const rollback = (ctx?: { previous?: AdminArticlesData }) => {
    if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
  };
  const failed = (fallback: string) => (err: unknown, _vars: unknown, ctx?: { previous?: AdminArticlesData }) => {
    rollback(ctx);
    toast.error(err instanceof Error && err.message ? err.message : fallback);
  };
  /** Server actions report failure as a result; turn it into a thrown error for onError. */
  const unwrap = async (promise: Promise<{ success: boolean; error?: string }>) => {
    const result = await promise;
    if (!result.success) throw new Error(result.error);
    return result;
  };

  const approveMutation = useMutation({
    mutationFn: (article: AdminArticle) => unwrap(approveArticle(article.id)),
    onMutate: (article) =>
      patchOne(article.id, (a) => {
        const r = a.pendingRevision;
        if (a.status === "approved" && r) {
          return {
            ...a,
            title: r.title,
            content: r.content,
            categoryId: r.categoryId ?? "",
            categoryName: categoryName(r.categoryId ?? ""),
            backgroundImageUrl: r.backgroundImageUrl ?? "",
            pendingRevision: null,
          };
        }
        return { ...a, status: "approved", pendingRevision: null };
      }),
    onError: failed(tPlus("approveFailed")),
    onSuccess: (_r, article) =>
      toast.success(article.pendingRevision && article.status === "approved" ? tPlus("changesApproved") : t("toastApproved")),
  });

  const rejectMutation = useMutation({
    mutationFn: (article: AdminArticle) => unwrap(rejectArticle(article.id)),
    onMutate: (article) =>
      patchOne(article.id, (a) =>
        a.status === "approved" && a.pendingRevision ? { ...a, pendingRevision: null } : { ...a, status: "rejected" }
      ),
    onError: failed(tPlus("rejectFailed")),
    onSuccess: (_r, article) =>
      toast.success(article.pendingRevision && article.status === "approved" ? tPlus("changesRejected") : t("toastRejected")),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => unwrap(adminDeleteArticle(id)),
    onMutate: (id) => {
      setDeleteTarget(null);
      return patchArticles((list) => list.filter((a) => a.id !== id));
    },
    onError: failed(tCommon("error")),
    onSuccess: () => toast.success(t("toastDeleted")),
  });

  const createMutation = useMutation({
    mutationFn: (values: ArticleFormValues) => unwrap(adminCreateArticle(toInput(values))),
    onMutate: async (values) => {
      const ctx = await patchArticles((list) => [
        {
          // Placeholder until the list is re-read with the real row.
          id: `pending-${Date.now()}`,
          title: values.title,
          content: values.content,
          status: "approved",
          categoryId: values.categoryId,
          categoryName: categoryName(values.categoryId),
          practitionerId: values.practitionerId,
          authorName: "",
          backgroundImageUrl: values.backgroundImageUrl,
          createdAt: new Date().toISOString(),
          pendingRevision: null,
        },
        ...list,
      ]);
      setForm(null);
      return ctx;
    },
    onError: failed(tCommon("error")),
    onSuccess: () => toast.success(t("toastCreated")),
    // The new row's id and author only exist on the server.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ article, values }: { article: AdminArticle; values: ArticleFormValues }) =>
      unwrap(adminUpdateArticle(article.id, toInput(values))),
    onMutate: async ({ article, values }) => {
      const ctx = await patchOne(article.id, (a) => ({
        ...a,
        title: values.title,
        content: values.content,
        categoryId: values.categoryId,
        categoryName: categoryName(values.categoryId),
        practitionerId: values.practitionerId,
        backgroundImageUrl: values.backgroundImageUrl,
        pendingRevision: null,
      }));
      setForm(null);
      return ctx;
    },
    onError: failed(tPlus("updateFailed")),
    onSuccess: () => toast.success(tPlus("toastUpdated")),
  });

  const handleSubmit = (values: ArticleFormValues) => {
    if (!values.title.trim() || !stripHtmlToText(values.content).trim()) {
      toast.error(t("errorTitleAndContentRequired"));
      return;
    }
    if (form?.mode === "edit") updateMutation.mutate({ article: form.article, values });
    else createMutation.mutate(values);
  };

  const needle = search.trim().toLowerCase();
  const filtered = articles
    .filter(
      (a) =>
        !needle ||
        a.title.toLowerCase().includes(needle) ||
        a.authorName.toLowerCase().includes(needle) ||
        (a.pendingRevision?.title.toLowerCase().includes(needle) ?? false)
    )
    // What's waiting for a decision first; newest first within each group.
    .sort((a, b) => Number(needsDecision(b)) - Number(needsDecision(a)));

  /** The form opens on the latest text: a waiting edit if there is one. */
  const latest = (a: AdminArticle): ArticleFormValues => ({
    title: a.pendingRevision?.title ?? a.title,
    content: a.pendingRevision?.content ?? a.content,
    categoryId: a.pendingRevision ? a.pendingRevision.categoryId ?? "" : a.categoryId,
    practitionerId: a.practitionerId,
    backgroundImageUrl: a.pendingRevision ? a.pendingRevision.backgroundImageUrl ?? "" : a.backgroundImageUrl,
  });

  if (isLoading) return <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  if (isError)
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
      </div>
    );

  return (
    <div>
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
        <h1 className="text-[28px] md:text-[36px] font-bold text-black">{t("heading")}</h1>
        <Button onClick={() => setForm({ mode: "create" })} className="bg-accent text-black"><Plus className="size-4 me-1" /> {t("newArticle")}</Button>
      </div>

      <div className="relative max-w-[400px] mb-6">
        <Search className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("searchPlaceholder")} className="ps-10 h-[50px]" />
      </div>

      {/* Card grid */}
      {filtered.length === 0 ? (
        <p className="text-center text-muted-foreground py-20">{t("empty")}</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
          {filtered.map((article) => {
            const hasRevision = article.status === "approved" && Boolean(article.pendingRevision);
            const shown = latest(article);
            const isPlaceholder = article.id.startsWith("pending-");
            return (
              <div key={article.id} className="rounded-[16px] border border-border bg-white overflow-hidden shadow-sm">
                <div className="relative h-[140px] bg-muted/20 overflow-hidden">
                  {shown.backgroundImageUrl ? (
                    <Image src={shown.backgroundImageUrl} alt={shown.title} fill className="object-cover" sizes="280px" />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-primary/20 to-accent/20" />
                  )}
                  <div className="absolute bottom-2 start-2 flex gap-1.5">
                    {article.categoryName && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full border border-[#9f9f9f]/40 bg-white/90 text-black">{article.categoryName}</span>
                    )}
                    <span className="text-[11px] px-2 py-0.5 rounded-full border border-[#9f9f9f]/40 bg-white/90 text-black">
                      {new Date(article.createdAt).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB")}
                    </span>
                  </div>
                </div>
                <div className="p-3 relative">
                  {!isPlaceholder && (
                    <div className="absolute top-2 end-2">
                      <ThreeDotsMenu items={[
                        ...(needsDecision(article)
                          ? [
                              { label: hasRevision ? tPlus("approveChanges") : t("approve"), onClick: () => approveMutation.mutate(article) },
                              { label: hasRevision ? tPlus("rejectChanges") : t("reject"), onClick: () => rejectMutation.mutate(article) },
                            ]
                          : []),
                        { label: tPlus("editTitle"), onClick: () => setForm({ mode: "edit", article }) },
                        { label: t("deleteArticle"), onClick: () => setDeleteTarget(article), destructive: true },
                      ]} />
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 mb-2 pe-8">
                    <StatusBadge status={article.status as "submitted" | "approved" | "rejected" | "draft"} />
                    {hasRevision && (
                      <span className="rounded-full border border-yellow-300 bg-yellow-100 px-2 py-0.5 text-[11px] text-yellow-800">
                        {tPlus("pendingChangesBadge")}
                      </span>
                    )}
                  </div>
                  <h3 className="text-[15px] font-medium text-black line-clamp-2 mb-1">{shown.title}</h3>
                  <p className="text-[13px] font-light text-[#9f9f9f] line-clamp-2 mb-2">{stripHtmlToText(shown.content)}</p>
                  <p className="text-[12px] text-black">{t("publishedBy", { author: article.authorName })}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / edit — Figma §37.2, with the image upload */}
      {form && (
        <ArticleFormDialog
          heading={form.mode === "edit" ? tPlus("editTitle") : t("createTitle")}
          submitLabel={form.mode === "edit" ? tPlus("saveChanges") : t("createButton")}
          note={form.mode === "edit" && form.article.status === "approved" && form.article.pendingRevision ? tPlus("adminEditPendingNote") : undefined}
          initial={form.mode === "edit" ? latest(form.article) : EMPTY_ARTICLE_FORM}
          categories={categories}
          practitioners={practitioners}
          labels={{
            category: t("categoryType"),
            selectPlaceholder: t("selectPlaceholder"),
            title: t("articleName"),
            typeHere: t("typeHerePlaceholder"),
            content: t("articleContent"),
            practitioner: t("assignPractitioner"),
            practitionerPlaceholder: t("selectOptional"),
          }}
          isSaving={createMutation.isPending || updateMutation.isPending}
          onClose={() => setForm(null)}
          onSubmit={handleSubmit}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleteTarget(null)}
          title={tPlus("deleteConfirmTitle")}
          description={tPlus("deleteConfirmBody", { title: deleteTarget.title })}
          confirmLabel={t("deleteArticle")}
          destructive
          onConfirm={() => deleteMutation.mutate(deleteTarget.id)}
        />
      )}
    </div>
  );
}
