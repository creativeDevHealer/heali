"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import { Search, Plus, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { ThreeDotsMenu } from "@/components/shared/three-dots-menu";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import type { Locale } from "@/i18n/request";
import { TAXONOMY_NAME_COLUMNS, localisedName, localisedNameMap } from "@/lib/taxonomy/localised";
import { RichTextEditor } from "@/components/shared/rich-text-editor";
import { sanitizeArticleHtml, stripHtmlToText } from "@/lib/utils/html-sanitize";

interface Article { id: string; title: string; content: string; authorName: string; status: string; backgroundImageUrl: string; categoryName: string; createdAt: string; }

interface ArticlesData {
  articles: Article[];
  categories: { id: string; name: string }[];
  practitioners: { id: string; name: string }[];
}

export default function AdminArticlesPage() {
  const t = useTranslations("admin.articles");
  const tCommon = useTranslations("common");
  const locale = useLocale() as Locale;
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);

  // Create form
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState("");
  const [newCategoryId, setNewCategoryId] = useState("");
  const [newPractitionerId, setNewPractitionerId] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin-articles"],
    queryFn: async (): Promise<ArticlesData> => {
      const supabase = createClient();
      const { data } = await supabase
        .from("articles")
        .select("id, title, content, status, background_image_url, category_id, created_at, users!author_id(full_name)")
        .order("created_at", { ascending: false });

      const catIds = [...new Set((data ?? []).map((a: Record<string, unknown>) => a.category_id as string).filter(Boolean))];
      let catMap = new Map<string, string>();
      if (catIds.length > 0) {
        const { data: cats } = await supabase
          .from("categories")
          .select(TAXONOMY_NAME_COLUMNS)
          .in("id", catIds);
        catMap = localisedNameMap(cats, locale);
      }

      const articles: Article[] = (data ?? []).map((a: Record<string, unknown>) => {
        const author = a.users as unknown as { full_name: string } | null;
        return {
          id: a.id as string, title: a.title as string, content: (a.content as string) ?? "",
          authorName: author?.full_name ?? "", status: a.status as string,
          backgroundImageUrl: (a.background_image_url as string) ?? "",
          categoryName: catMap.get(a.category_id as string) ?? "",
          createdAt: a.created_at as string,
        };
      });

      // Load categories + practitioners for create modal
      // The picker stores the id; only its label follows the reader.
      const { data: catRows } = await supabase
        .from("categories")
        .select(TAXONOMY_NAME_COLUMNS)
        .order("name");
      const cats = (catRows ?? []).map((c) => ({ id: c.id as string, name: localisedName(c, locale) }));

      const { data: pracs } = await supabase
        .from("practitioner_profiles")
        .select("id, users!inner(full_name)")
        .eq("verification_status", "approved");
      const practitioners = (pracs ?? []).map((p: Record<string, unknown>) => {
        const u = p.users as unknown as { full_name: string };
        return { id: p.id as string, name: u.full_name };
      });

      return { articles, categories: cats, practitioners };
    },
  });

  const articles = data?.articles ?? [];
  const categories = data?.categories ?? [];
  const practitioners = data?.practitioners ?? [];

  const handleApprove = async (id: string) => {
    const supabase = createClient();
    await supabase.from("articles").update({ status: "approved", updated_at: new Date().toISOString() }).eq("id", id);
    toast.success(t("toastApproved")); void refetch();
  };

  const handleReject = async (id: string) => {
    const supabase = createClient();
    await supabase.from("articles").update({ status: "rejected", updated_at: new Date().toISOString() }).eq("id", id);
    toast.success(t("toastRejected")); void refetch();
  };

  const handleDelete = async (id: string) => {
    const supabase = createClient();
    await supabase.from("articles").delete().eq("id", id);
    toast.success(t("toastDeleted")); void refetch();
  };

  const handleCreate = async () => {
    if (!newTitle.trim() || !newContent.trim()) { toast.error(t("errorTitleAndContentRequired")); return; }
    setIsCreating(true);
    const supabase = createClient();
    const slug = newTitle.toLowerCase().replace(/[^\w\s\u0590-\u05FF]/g, "").replace(/\s+/g, "-").slice(0, 60) + "-" + Date.now().toString(36);
    // Admin gets auto-approved
    const { data: { user } } = await supabase.auth.getUser();
    await supabase.from("articles").insert({
      title: newTitle,
      content: sanitizeArticleHtml(newContent),
      slug,
      category_id: newCategoryId || null,
      practitioner_id: newPractitionerId || null,
      author_id: user?.id,
      status: "approved",
    });
    toast.success(t("toastCreated")); setShowCreate(false); setNewTitle(""); setNewContent(""); void refetch();
    setIsCreating(false);
  };

  const filtered = articles.filter((a) => !search || a.title.includes(search) || a.authorName.includes(search));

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
        <Button onClick={() => setShowCreate(true)} className="bg-accent text-black"><Plus className="size-4 me-1" /> {t("newArticle")}</Button>
      </div>

      <div className="relative max-w-[400px] mb-6">
        <Search className="absolute top-1/2 right-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("searchPlaceholder")} className="pe-10 h-[50px]" />
      </div>

      {/* Card grid */}
      {filtered.length === 0 ? (
        <p className="text-center text-muted-foreground py-20">{t("empty")}</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
          {filtered.map((article) => (
            <div key={article.id} className="rounded-[16px] border border-border bg-white overflow-hidden shadow-sm">
              <div className="relative h-[140px] bg-muted/20 overflow-hidden">
                {article.backgroundImageUrl ? (
                  <Image src={article.backgroundImageUrl} alt={article.title} fill className="object-cover" />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-primary/20 to-accent/20" />
                )}
                <div className="absolute bottom-2 right-2 flex gap-1.5">
                  {article.categoryName && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full border border-[#9f9f9f]/40 bg-white/90 text-black">{article.categoryName}</span>
                  )}
                  <span className="text-[11px] px-2 py-0.5 rounded-full border border-[#9f9f9f]/40 bg-white/90 text-black">
                    {new Date(article.createdAt).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB")}
                  </span>
                </div>
              </div>
              <div className="p-3 relative">
                <div className="absolute top-2 left-2">
                  <ThreeDotsMenu items={[
                    ...(article.status === "submitted" ? [{ label: t("approve"), onClick: () => handleApprove(article.id) }] : []),
                    ...(article.status === "submitted" ? [{ label: t("reject"), onClick: () => handleReject(article.id) }] : []),
                    { label: t("deleteArticle"), onClick: () => handleDelete(article.id), destructive: true },
                  ]} />
                </div>
                <div className="flex gap-2 mb-2">
                  <StatusBadge status={article.status as "submitted" | "approved" | "rejected" | "draft"} />
                </div>
                <h3 className="text-[15px] font-medium text-black line-clamp-2 mb-1">{article.title}</h3>
                <p className="text-[13px] font-light text-[#9f9f9f] line-clamp-2 mb-2">{stripHtmlToText(article.content)}</p>
                <p className="text-[12px] text-black">{t("publishedBy", { author: article.authorName })}</p>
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
              <h2 className="text-[26px] md:text-[30px] font-bold text-black">{t("createTitle")}</h2>
              <button type="button" onClick={() => setShowCreate(false)} aria-label={tCommon("close")}><X className="size-6 text-muted-foreground" aria-hidden /></button>
            </div>
            <div className="flex flex-col gap-5">
              <div className="flex flex-col gap-1">
                <label className="text-[16px] text-black">{t("categoryType")}</label>
                <select value={newCategoryId} onChange={(e) => setNewCategoryId(e.target.value)} className="h-[50px] rounded-[10px] border border-border-input bg-white px-3 text-[14px]">
                  <option value="">{t("selectPlaceholder")}</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[16px] text-black">{t("assignPractitioner")}</label>
                <select value={newPractitionerId} onChange={(e) => setNewPractitionerId(e.target.value)} className="h-[50px] rounded-[10px] border border-border-input bg-white px-3 text-[14px]">
                  <option value="">{t("selectOptional")}</option>
                  {practitioners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[16px] text-black">{t("articleName")}</label>
                <Input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder={t("typeHerePlaceholder")} />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[16px] text-black">{t("articleContent")}</label>
                {/* No placeholder prop — the editor falls back to its own
                    translated placeholder, which a hardcoded string would shadow. */}
                <RichTextEditor value={newContent} onChange={setNewContent} />
              </div>
              <Button onClick={handleCreate} disabled={isCreating} className="w-full h-[48px] bg-accent text-black text-[16px]">
                {isCreating ? <Spinner size="sm" /> : t("createButton")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
