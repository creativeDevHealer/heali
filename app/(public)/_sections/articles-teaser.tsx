"use client";

import Link from "next/link";
import Image from "next/image";
import { ArrowLeft } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { PAGE_CONTAINER, SECTION_Y } from "@/components/shared/page-container";

/** One published article on the home page — read by the page from the same source as /articles. */
export interface TeaserArticle {
  id: string;
  slug: string;
  title: string;
  /** Plain text, already stripped of markup. */
  excerpt: string;
  categoryName: string;
  authorName: string;
  createdAt: string;
  /** The article's own cover, or "" for none. */
  image: string;
}

/** Covers for articles that don't have their own, so the row keeps its look. */
const FALLBACK_IMAGES = [
  "/images/articles/article-1.jpg",
  "/images/articles/article-2.jpg",
  "/images/articles/article-3.jpg",
];

/**
 * The home page's articles row.
 *
 * Client notes 2026-10-04 §2: these were three placeholder cards whose text
 * came from the message files, and every one of them linked to the /articles
 * list — so opening an article from the home page never opened an article.
 * They are now the latest published articles, each linking to its own page;
 * with none published yet, the section stays out rather than show cards that
 * lead nowhere.
 */
export function ArticlesTeaser({ articles }: { articles: TeaserArticle[] }) {
  const t = useTranslations("home.articles");
  const tDetail = useTranslations("contentPages.articleDetail");
  const locale = useLocale();

  if (articles.length === 0) return null;

  return (
    <section className={`${PAGE_CONTAINER} ${SECTION_Y}`}>
      <div className="mb-6 md:mb-8 flex items-end justify-between">
        <h2 className="text-[24px] md:text-[30px] font-semibold text-foreground">
          {t("title")}
        </h2>
        <Link
          href="/articles"
          className="flex items-center gap-1 text-[14px] font-medium text-primary hover:underline"
        >
          <ArrowLeft className="size-4 ltr:rotate-180" />
          {t("viewAll")}
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
        {articles.map((article, index) => {
          const date = new Date(article.createdAt).toLocaleDateString(locale === "en" ? "en-GB" : "he-IL", {
            timeZone: "Asia/Jerusalem",
          });
          return (
          <Link
            key={article.id}
            href={`/articles/${encodeURIComponent(article.slug)}`}
            className="group overflow-hidden rounded-[20px] border border-border-input bg-white transition-shadow hover:shadow-lg"
          >
            {/* Image area */}
            <div className="relative h-[160px] md:h-[184px] w-full">
              <Image
                src={article.image || FALLBACK_IMAGES[index % FALLBACK_IMAGES.length]}
                alt={article.title}
                fill
                className="object-cover"
              />
              <div className="absolute bottom-2 start-2 flex gap-2">
                {article.categoryName && (
                  <span className="rounded-full bg-accent/90 px-3 py-1 text-[12px] font-medium text-foreground">
                    {article.categoryName}
                  </span>
                )}
                <span className="rounded-full bg-white/90 px-3 py-1 text-[12px] text-muted-foreground">
                  {date}
                </span>
              </div>
            </div>

            {/* Content area */}
            <div className="p-4">
              <h3 className="text-[16px] font-medium text-foreground line-clamp-1">
                {article.title}
              </h3>
              <p className="mt-1 text-[14px] font-light leading-[18px] text-muted-foreground line-clamp-2">
                {article.excerpt}
              </p>
              {article.authorName && (
                <div className="mt-3 flex items-center gap-2">
                  <div className="flex size-[31px] items-center justify-center rounded-full bg-muted text-[12px] font-medium text-foreground">
                    {article.authorName.charAt(0)}
                  </div>
                  <span className="text-[14px] font-light text-foreground">
                    {tDetail("publishedBy", { author: article.authorName })}
                  </span>
                </div>
              )}
            </div>
          </Link>
          );
        })}
      </div>
    </section>
  );
}
