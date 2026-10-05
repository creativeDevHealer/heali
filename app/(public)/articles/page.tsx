"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import Link from "next/link";
import { Search, ChevronDown } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shared/empty-state";
import { ARTICLE_GRID, PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";
import { stripHtmlToText } from "@/lib/utils/html-sanitize";
import { fetchPublicArticles, fetchArticleCategories, type PublicArticle } from "./actions";

export default function ArticlesPage() {
  const t = useTranslations("contentPages.articles");
  const tPlus = useTranslations("contentPlus.publicArticles");
  // Category names follow the reader's language, so both caches are per locale.
  const locale = useLocale();
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");
  // §11.1 — every article is reachable, not only the newest page of them.
  const [page, setPage] = useState(1);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["public-articles", locale, submittedSearch, categoryId, page],
    queryFn: () =>
      fetchPublicArticles({
        search: submittedSearch || undefined,
        categoryId: categoryId || undefined,
        page,
      }),
    // Keep the current page on screen while the next one loads.
    placeholderData: keepPreviousData,
  });
  // Separate from the list: the categories don't change with the page.
  const { data: categories = [] } = useQuery({
    queryKey: ["public-article-categories", locale],
    queryFn: () => fetchArticleCategories(),
    staleTime: 5 * 60 * 1000,
  });

  const articles = data?.articles ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;
  // The server answers with the page it actually served (it restarts at 1 when
  // the requested one no longer exists).
  const currentPage = data?.page ?? page;

  // A new search or category starts from the first page.
  const handleSearch = () => {
    setSubmittedSearch(search.trim());
    setPage(1);
  };
  const handleCategoryChange = (id: string) => {
    setCategoryId(id);
    setPage(1);
  };
  const goToPage = (next: number) => {
    setPage(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (isError) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
        <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">{t("title")}</h1>
        <p className="text-[16px] text-muted-foreground mb-6">{t("count", { count: total })}</p>

        {/* Filters */}
        <div className="flex flex-col sm:flex-row gap-3 mb-8">
          <div className="relative flex-1 max-w-[400px]">
            <Search className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSearch()}
              placeholder={t("searchPlaceholder")}
              className="ps-10 h-[50px]"
            />
          </div>
          <div className="relative w-full sm:w-[220px]">
            <select
              value={categoryId}
              onChange={(e) => handleCategoryChange(e.target.value)}
              className="w-full h-[50px] rounded-[10px] border border-border-input bg-white px-3 pe-8 text-[14px] appearance-none"
            >
              <option value="">{t("allCategories")}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <ChevronDown className="absolute top-1/2 end-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
          </div>
        </div>

        {isLoading && (
          <div className="flex justify-center py-20"><Spinner /></div>
        )}

        {!isLoading && articles.length === 0 && (
          <EmptyState title={t("emptyTitle")} description={t("emptyDescription")} />
        )}

        {!isLoading && articles.length > 0 && (
          <div className={ARTICLE_GRID}>
            {articles.map((article) => (
              <ArticleCard key={article.id} article={article} />
            ))}
          </div>
        )}

        {/* Pagination — same pattern as the discovery page */}
        {!isLoading && totalPages > 1 && (
          <nav aria-label={tPlus("paginationLabel")} className="mt-10 flex items-center justify-center gap-2">
            <Button
              variant="secondary"
              disabled={currentPage <= 1}
              onClick={() => goToPage(currentPage - 1)}
              className="bg-white border border-border"
            >
              {tPlus("previous")}
            </Button>
            {Array.from({ length: totalPages }, (_, i) => i + 1)
              // First, last, the current page and its neighbours.
              .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
              .map((p, i, arr) => (
                <span key={p} className="flex items-center gap-1">
                  {i > 0 && p - arr[i - 1] > 1 && <span className="px-1 text-muted-foreground" aria-hidden>…</span>}
                  <button
                    type="button"
                    onClick={() => goToPage(p)}
                    aria-current={p === currentPage ? "page" : undefined}
                    aria-label={tPlus("pageLabel", { page: p })}
                    className={`size-[36px] rounded-full text-[14px] transition-colors ${
                      p === currentPage
                        ? "bg-primary text-white"
                        : "bg-white border border-border text-black hover:bg-muted/10"
                    }`}
                  >
                    {p}
                  </button>
                </span>
              ))}
            <Button
              variant="secondary"
              disabled={currentPage >= totalPages}
              onClick={() => goToPage(currentPage + 1)}
              className="bg-white border border-border"
            >
              {tPlus("next")}
            </Button>
          </nav>
        )}
      </div>
    </div>
  );
}

function ArticleCard({ article }: { article: PublicArticle }) {
  const t = useTranslations("contentPages.articles");
  const locale = useLocale();
  const date = new Date(article.createdAt).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB");

  return (
    <Link href={`/articles/${article.slug}`} className="group">
      <div className="rounded-[16px] border border-border bg-white overflow-hidden shadow-sm hover:shadow-md transition-shadow">
        {/* Image */}
        <div className="relative h-[160px] bg-muted/20 overflow-hidden">
          {article.backgroundImageUrl ? (
            <Image src={article.backgroundImageUrl} alt={article.title} fill className="object-cover group-hover:scale-105 transition-transform" />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-primary/20 to-accent/20" />
          )}
          <div className="absolute bottom-2 start-2 flex gap-1.5">
            {article.categoryName && (
              <span className="text-[11px] px-2 py-0.5 rounded-full border border-[#9f9f9f]/40 bg-white/90 text-black">
                {article.categoryName}
              </span>
            )}
            <span className="text-[11px] px-2 py-0.5 rounded-full border border-[#9f9f9f]/40 bg-white/90 text-black">
              {date}
            </span>
          </div>
        </div>

        {/* Body */}
        <div className="p-3">
          <h3 className="text-[15px] font-medium text-black line-clamp-2 mb-1">{article.title}</h3>
          <p className="text-[13px] font-light text-[#9f9f9f] line-clamp-2 mb-2">{stripHtmlToText(article.content)}</p>
          <p className="text-[12px] text-black">{t("publishedBy", { author: article.authorName })}</p>
        </div>
      </div>
    </Link>
  );
}
