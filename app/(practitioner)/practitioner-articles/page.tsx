"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Plus, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { ThreeDotsMenu } from "@/components/shared/three-dots-menu";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import {
  ArticleFormDialog,
  EMPTY_ARTICLE_FORM,
  type ArticleFormValues,
} from "@/components/shared/article-form-dialog";
import { stripHtmlToText } from "@/lib/utils/html-sanitize";
import { toast } from "sonner";
import { ARTICLE_GRID, PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";
import {
  fetchMyArticles,
  createArticle,
  updateArticle,
  deleteArticle,
  fetchCategories,
  type ArticleItem,
} from "./actions";

const QUERY_KEY = ["practitioner-articles"] as const;

type ArticlesData = {
  articles: ArticleItem[];
  categories: { id: string; name: string }[];
};

/** Which form is open: a new article, or an edit of one. */
type FormState = { mode: "create" } | { mode: "edit"; article: ArticleItem };

export default function PractitionerArticlesPage() {
  const t = useTranslations("practitioner");
  const tPlus = useTranslations("contentPlus.articles");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<FormState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ArticleItem | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async (): Promise<ArticlesData> => {
      const [arts, cats] = await Promise.all([fetchMyArticles(), fetchCategories()]);
      return { articles: arts, categories: cats };
    },
  });

  /** Optimistic writes all share this: snapshot, patch the list, roll back on failure. */
  const patchArticles = async (patch: (articles: ArticleItem[]) => ArticleItem[]) => {
    await queryClient.cancelQueries({ queryKey: QUERY_KEY });
    const previous = queryClient.getQueryData<ArticlesData>(QUERY_KEY);
    queryClient.setQueryData<ArticlesData>(QUERY_KEY, (old) =>
      old ? { ...old, articles: patch(old.articles) } : old
    );
    return { previous };
  };
  const rollback = (ctx?: { previous?: ArticlesData }) => {
    if (ctx?.previous) queryClient.setQueryData(QUERY_KEY, ctx.previous);
  };
  const categoryName = (id: string) => data?.categories.find((c) => c.id === id)?.name ?? "";

  const createMutation = useMutation({
    mutationFn: async (values: ArticleFormValues) => {
      const result = await createArticle({
        title: values.title,
        content: values.content,
        categoryId: values.categoryId,
        backgroundImageUrl: values.backgroundImageUrl || null,
      });
      if (!result.success) throw new Error(result.error);
      return result;
    },
    onMutate: async (values) => {
      const ctx = await patchArticles((articles) => [
        {
          // Placeholder until the list is re-read with the real row.
          id: `pending-${Date.now()}`,
          title: values.title,
          content: values.content,
          categoryId: values.categoryId,
          categoryName: categoryName(values.categoryId),
          status: "submitted",
          backgroundImageUrl: values.backgroundImageUrl,
          createdAt: new Date().toISOString(),
          isAuthor: true,
          pendingRevision: null,
          canHoldRevision: articles[0]?.canHoldRevision ?? false,
        },
        ...articles,
      ]);
      setForm(null);
      return ctx;
    },
    onError: (err, _values, ctx) => {
      rollback(ctx);
      toast.error(err instanceof Error && err.message ? err.message : tCommon("error"));
    },
    onSuccess: () => toast.success(t("articles.submittedForApproval")),
    // The new row's id and slug only exist on the server.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ article, values }: { article: ArticleItem; values: ArticleFormValues }) => {
      const result = await updateArticle(article.id, {
        title: values.title,
        content: values.content,
        categoryId: values.categoryId,
        backgroundImageUrl: values.backgroundImageUrl || null,
      });
      if (!result.success) throw new Error(result.error);
      return result;
    },
    onMutate: async ({ article, values }) => {
      const now = new Date().toISOString();
      const ctx = await patchArticles((articles) =>
        articles.map((a) => {
          if (a.id !== article.id) return a;
          // A live article keeps its published text; the edit waits beside it.
          if (a.status === "approved" && a.canHoldRevision) {
            return {
              ...a,
              pendingRevision: {
                title: values.title,
                content: values.content,
                categoryId: values.categoryId || null,
                backgroundImageUrl: values.backgroundImageUrl || null,
                submittedAt: now,
              },
            };
          }
          return {
            ...a,
            title: values.title,
            content: values.content,
            categoryId: values.categoryId,
            categoryName: categoryName(values.categoryId),
            backgroundImageUrl: values.backgroundImageUrl,
            status: "submitted",
            pendingRevision: null,
          };
        })
      );
      setForm(null);
      return ctx;
    },
    onError: (err, _vars, ctx) => {
      rollback(ctx);
      toast.error(err instanceof Error && err.message ? err.message : tCommon("error"));
    },
    onSuccess: (result) => {
      toast.success(result.mode === "revision" ? tPlus("revisionSubmitted") : tPlus("resubmitted"));
    },
    // Before the content migration a live article is hidden and resubmitted
    // rather than given a revision; re-read this one list to show which.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const result = await deleteArticle(id);
      if (!result.success) throw new Error(result.error);
      return result;
    },
    onMutate: async (id) => {
      setDeleteTarget(null);
      return patchArticles((articles) => articles.filter((a) => a.id !== id));
    },
    onError: (err, _id, ctx) => {
      rollback(ctx);
      toast.error(err instanceof Error && err.message ? err.message : tCommon("error"));
    },
    onSuccess: () => toast.success(t("articles.deleted")),
  });

  const handleSubmit = (values: ArticleFormValues) => {
    if (!values.title.trim() || !stripHtmlToText(values.content).trim()) {
      toast.error(t("articles.validationRequired"));
      return;
    }
    if (form?.mode === "edit") updateMutation.mutate({ article: form.article, values });
    else createMutation.mutate(values);
  };

  if (isLoading) {
    return <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  }
  if (isError || !data) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("articles.loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("core.retry")}</Button>
      </div>
    );
  }

  const articles = data.articles;
  const categories = data.categories;
  const needle = search.trim().toLowerCase();
  const filtered = articles.filter((a) => {
    if (!needle) return true;
    const title = (a.pendingRevision?.title ?? a.title).toLowerCase();
    return title.includes(needle) || a.categoryName.toLowerCase().includes(needle);
  });

  /** What the author last wrote: the waiting edit if there is one. */
  const latest = (a: ArticleItem): ArticleFormValues => ({
    title: a.pendingRevision?.title ?? a.title,
    content: a.pendingRevision?.content ?? a.content,
    categoryId: a.pendingRevision ? a.pendingRevision.categoryId ?? "" : a.categoryId,
    practitionerId: "",
    backgroundImageUrl: a.pendingRevision
      ? a.pendingRevision.backgroundImageUrl ?? ""
      : a.backgroundImageUrl,
  });

  return (
    <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
        <h1 className="text-[28px] md:text-[36px] font-bold text-black">{t("myArticles")}</h1>
        <Button onClick={() => setForm({ mode: "create" })} className="bg-accent text-black">
          <Plus className="size-4 me-1" /> {t("articles.newArticle")}
        </Button>
      </div>

      {/* Search */}
      <div className="relative max-w-[520px] mb-6">
        <Search className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("articles.searchPlaceholder")}
          className="ps-10 h-[50px]"
        />
      </div>

      {/* Articles grid */}
      {filtered.length === 0 ? (
        <EmptyState title={t("articles.emptyTitle")} description={t("articles.emptyDescription")} />
      ) : (
        <div className={ARTICLE_GRID}>
          {filtered.map((article) => {
            const shown = latest(article);
            return (
              <div key={article.id} className="rounded-[16px] border border-border bg-white overflow-hidden shadow-sm">
                {/* Image */}
                <div
                  className="h-[140px] bg-muted/20"
                  style={shown.backgroundImageUrl ? {
                    backgroundImage: `url(${shown.backgroundImageUrl})`,
                    backgroundSize: "cover",
                    backgroundPosition: "center",
                  } : undefined}
                />

                {/* Body */}
                <div className="p-3 relative">
                  {/* Only the writer edits or deletes (PRD §11.2); an article
                      an admin attributed to this therapist has no menu. */}
                  {article.isAuthor && !article.id.startsWith("pending-") && (
                    <div className="absolute top-2 end-2">
                      <ThreeDotsMenu
                        items={[
                          { label: t("articles.edit"), onClick: () => setForm({ mode: "edit", article }) },
                          { label: t("articles.delete"), onClick: () => setDeleteTarget(article), destructive: true },
                        ]}
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 mb-2 pe-8">
                    {article.categoryName && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full border border-muted/30 text-muted-foreground">
                        {article.categoryName}
                      </span>
                    )}
                    <StatusBadge status={article.status as "submitted" | "approved" | "rejected" | "draft"} />
                    {article.pendingRevision && (
                      <span className="rounded-full border border-yellow-300 bg-yellow-100 px-2 py-0.5 text-[11px] text-yellow-800">
                        {tPlus("pendingChangesBadge")}
                      </span>
                    )}
                  </div>

                  <h3 className="text-[15px] font-medium text-black line-clamp-2 mb-1">{shown.title}</h3>
                  <p className="text-[13px] font-light text-[#9f9f9f] line-clamp-2">{stripHtmlToText(shown.content)}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / edit */}
      {form && (
        <ArticleFormDialog
          heading={form.mode === "edit" ? tPlus("editTitle") : t("articles.createTitle")}
          submitLabel={form.mode === "edit" ? tPlus("saveChanges") : t("articles.createButton")}
          note={
            form.mode === "edit" && form.article.status === "approved" && form.article.canHoldRevision
              ? tPlus("editPublishedNote")
              : undefined
          }
          initial={form.mode === "edit" ? latest(form.article) : EMPTY_ARTICLE_FORM}
          categories={categories}
          labels={{
            category: t("articles.categoryLabel"),
            selectPlaceholder: t("articles.selectPlaceholder"),
            title: t("articles.titleLabel"),
            typeHere: t("articles.typeHerePlaceholder"),
            content: t("articles.contentLabel"),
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
          confirmLabel={t("articles.delete")}
          destructive
          onConfirm={() => deleteMutation.mutate(deleteTarget.id)}
        />
      )}
    </div>
  );
}
