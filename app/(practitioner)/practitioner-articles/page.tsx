"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Plus, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { ThreeDotsMenu } from "@/components/shared/three-dots-menu";
import { EmptyState } from "@/components/shared/empty-state";
import { RichTextEditor } from "@/components/shared/rich-text-editor";
import { stripHtmlToText } from "@/lib/utils/html-sanitize";
import { toast } from "sonner";
import {
  fetchMyArticles,
  createArticle,
  deleteArticle,
  fetchCategories,
} from "./actions";

export default function PractitionerArticlesPage() {
  const t = useTranslations("practitioner");
  const tCommon = useTranslations("common");
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);

  // Create form
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState("");
  const [newCategoryId, setNewCategoryId] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["practitioner-articles"],
    queryFn: async () => {
      const [arts, cats] = await Promise.all([fetchMyArticles(), fetchCategories()]);
      return { articles: arts, categories: cats };
    },
  });

  const handleCreate = async () => {
    if (!newTitle.trim() || !newContent.trim()) {
      toast.error(t("articles.validationRequired"));
      return;
    }
    setIsCreating(true);
    const result = await createArticle(newTitle, newContent, newCategoryId);
    if (result.success) {
      toast.success(t("articles.submittedForApproval"));
      setShowCreate(false);
      setNewTitle("");
      setNewContent("");
      setNewCategoryId("");
      void refetch();
    } else {
      toast.error(result.error);
    }
    setIsCreating(false);
  };

  const handleDelete = async (id: string) => {
    const result = await deleteArticle(id);
    if (result.success) {
      toast.success(t("articles.deleted"));
      void refetch();
    } else {
      toast.error(result.error);
    }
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
  const filtered = articles.filter((a) =>
    !search ||
      a.title.toLowerCase().includes(search.toLowerCase()) ||
      a.categoryName.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="mx-auto max-w-[1440px] px-4 md:px-[50px] py-6 md:py-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
        <h1 className="text-[28px] md:text-[36px] font-bold text-black">{t("myArticles")}</h1>
        <Button onClick={() => setShowCreate(true)} className="bg-accent text-black">
          <Plus className="size-4 me-1" /> {t("articles.newArticle")}
        </Button>
      </div>

      {/* Search */}
      <div className="relative max-w-[520px] mb-6">
        <Search className="absolute top-1/2 right-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("articles.searchPlaceholder")}
          className="pe-10 h-[50px]"
        />
      </div>

      {/* Articles grid */}
      {filtered.length === 0 ? (
        <EmptyState title={t("articles.emptyTitle")} description={t("articles.emptyDescription")} />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
          {filtered.map((article) => (
            <div key={article.id} className="rounded-[16px] border border-border bg-white overflow-hidden shadow-sm">
              {/* Image */}
              <div
                className="h-[140px] bg-muted/20"
                style={article.backgroundImageUrl ? {
                  backgroundImage: `url(${article.backgroundImageUrl})`,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                } : undefined}
              />

              {/* Body */}
              <div className="p-3 relative">
                <div className="absolute top-2 left-2">
                  <ThreeDotsMenu
                    items={[
                      { label: t("articles.edit"), onClick: () => { setNewTitle(article.title); setNewContent(article.content); setShowCreate(true); } },
                      { label: t("articles.delete"), onClick: () => handleDelete(article.id), destructive: true },
                    ]}
                  />
                </div>

                <div className="flex gap-2 mb-2">
                  {article.categoryName && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full border border-muted/30 text-muted-foreground">
                      {article.categoryName}
                    </span>
                  )}
                  <StatusBadge status={article.status as "submitted" | "approved" | "rejected" | "draft"} />
                </div>

                <h3 className="text-[15px] font-medium text-black line-clamp-2 mb-1">{article.title}</h3>
                <p className="text-[13px] font-light text-[#9f9f9f] line-clamp-2">{stripHtmlToText(article.content)}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create article modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-[636px] rounded-[20px] bg-white p-6 md:p-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-[26px] md:text-[30px] font-bold text-black">{t("articles.createTitle")}</h2>
              <button type="button" onClick={() => setShowCreate(false)} aria-label={tCommon("close")}>
                <X className="size-6 text-muted-foreground" aria-hidden />
              </button>
            </div>

            <div className="flex flex-col gap-5">
              <div className="flex flex-col gap-1">
                <label className="text-[16px] text-black">{t("articles.categoryLabel")}</label>
                <select
                  value={newCategoryId}
                  onChange={(e) => setNewCategoryId(e.target.value)}
                  className="h-[50px] rounded-[10px] border border-border-input bg-white px-3 text-[14px]"
                >
                  <option value="">{t("articles.selectPlaceholder")}</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[16px] text-black">{t("articles.titleLabel")}</label>
                <Input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder={t("articles.typeHerePlaceholder")}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[16px] text-black">{t("articles.contentLabel")}</label>
                {/* No `placeholder` prop — the editor falls back to its own
                    translated placeholder, which a hardcoded prop would shadow. */}
                <RichTextEditor value={newContent} onChange={setNewContent} />
              </div>

              <Button
                onClick={handleCreate}
                disabled={isCreating}
                className="w-full h-[48px] bg-accent text-black text-[16px]"
              >
                {isCreating ? <Spinner size="sm" /> : t("articles.createButton")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
