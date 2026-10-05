import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { fetchArticleBySlug } from "../actions";
import { createClient } from "@/lib/supabase/server";
import { sanitizeArticleHtml, stripHtmlToText } from "@/lib/utils/html-sanitize";
import { NARROW_COLUMN, PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const article = await fetchArticleBySlug(slug);
  if (!article) {
    const t = await getTranslations("contentPages.articleDetail");
    return { title: t("notFoundTitle") };
  }
  // Strip HTML so the OpenGraph / meta description is plain text.
  const description = stripHtmlToText(article.content).slice(0, 160);
  return {
    title: `${article.title} | Heali`,
    description,
    openGraph: {
      title: article.title,
      description,
      images: article.backgroundImageUrl ? [article.backgroundImageUrl] : undefined,
    },
  };
}

export default async function ArticleDetailPage({ params }: PageProps) {
  const { slug } = await params;
  const locale = await getLocale();
  const article = await fetchArticleBySlug(slug);

  if (!article) {
    notFound();
  }

  const t = await getTranslations("contentPages.articleDetail");

  const date = new Date(article.createdAt).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  return (
    // The outer element has the body's own background, so it can be the page
    // container and the inner one the start-aligned reading column.
    <div className={`min-h-screen bg-background ${PAGE_CONTAINER}`}>
      <div className={`${NARROW_COLUMN} ${PAGE_BODY_Y}`}>
        {/* Back */}
        <Link
          href="/articles"
          className="inline-flex items-center gap-2 mb-6 text-[16px] text-muted-foreground hover:text-black transition-colors"
        >
          <div className="size-[36px] rounded-full border border-border flex items-center justify-center">
            <ArrowRight className="size-4 ltr:rotate-180" />
          </div>
          {t("back")}
        </Link>

        {/* Hero image */}
        {article.backgroundImageUrl && (
          <div className="relative w-full h-[300px] md:h-[400px] rounded-[16px] overflow-hidden mb-6">
            <Image
              src={article.backgroundImageUrl}
              alt={article.title}
              fill
              className="object-cover"
            />
          </div>
        )}

        {/* Meta */}
        <div className="flex items-center gap-3 mb-4">
          {article.categoryName && (
            <span className="text-[13px] px-3 py-1 rounded-full border border-[#d7d7d7] text-black">
              {article.categoryName}
            </span>
          )}
          <span className="text-[14px] text-muted-foreground">{date}</span>
        </div>

        {/* Title */}
        <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">
          {article.title}
        </h1>

        <p className="text-[16px] text-muted-foreground mb-8">
          {t("publishedBy", { author: article.authorName })}
        </p>

        {/* Content — sanitized at render to defend against malformed/legacy
            HTML in the article store. Defends against XSS even though the
            create paths already sanitize on save (defense in depth). */}
        <div
          className="article-body text-[16px] leading-relaxed text-[#333] [&_h2]:text-[22px] [&_h2]:font-bold [&_h2]:text-black [&_h2]:mt-6 [&_h2]:mb-3 [&_h3]:text-[18px] [&_h3]:font-bold [&_h3]:text-black [&_h3]:mt-5 [&_h3]:mb-2 [&_p]:mb-4 [&_ul]:list-disc [&_ul]:pe-6 [&_ul]:mb-4 [&_ol]:list-decimal [&_ol]:pe-6 [&_ol]:mb-4 [&_li]:mb-1 [&_a]:text-primary [&_a]:underline [&_blockquote]:border-s-4 [&_blockquote]:border-accent [&_blockquote]:ps-4 [&_blockquote]:italic [&_blockquote]:my-4 [&_strong]:font-bold"
          dangerouslySetInnerHTML={{ __html: sanitizeArticleHtml(article.content) }}
        />

        {/* Related practitioners */}
        {/* The Hebrew name, not the displayed one: this matches against the
            treatment types, which are keyed on their Hebrew names. */}
        <RelatedPractitioners categoryName={article.categoryNameHe} />
      </div>
    </div>
  );
}

/** @param categoryName the category's HEBREW name — this is a match, not a label. */
async function RelatedPractitioners({ categoryName }: { categoryName: string }) {
  if (!categoryName) return null;

  const supabase = await createClient();

  // Find practitioners with matching domain names
  const { data: domains } = await supabase
    .from("treatment_domains")
    .select("id")
    .ilike("name", `%${categoryName}%`)
    .limit(3);

  if (!domains || domains.length === 0) return null;

  const domainIds = domains.map((d: { id: string }) => d.id);

  const { data: practitioners } = await supabase
    .from("practitioner_profiles")
    .select("id, user_id, price, city, average_rating, total_reviews, bio, profile_photo_url, domain_ids, display_name")
    .eq("verification_status", "approved")
    .eq("is_publicly_visible", true)
    .overlaps("domain_ids", domainIds)
    .limit(3);

  if (!practitioners || practitioners.length === 0) return null;

  const t = await getTranslations("contentPages.articleDetail");

  return (
    <section className="mt-12">
      <h2 className="text-[24px] font-semibold text-black mb-6">{t("relatedTherapists")}</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        {practitioners.map((p: Record<string, unknown>) => {
          const displayName = (p.display_name as string) ?? "";
          return (
            <Link key={p.id as string} href={`/practitioners/${p.id}`} className="rounded-[16px] border border-border bg-white p-4 hover:shadow-md transition-shadow">
              <div className="flex items-center gap-3 mb-2">
                <div className="size-[48px] rounded-full bg-muted/20 overflow-hidden relative">
                  {p.profile_photo_url ? (
                    <Image src={p.profile_photo_url as string} alt="" fill className="object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-muted-foreground text-[14px]">{displayName.slice(0, 2)}</div>
                  )}
                </div>
                <div>
                  <p className="text-[16px] font-medium text-black">{displayName}</p>
                  <p className="text-[14px] text-muted-foreground">{(p.city as string) ?? ""}</p>
                </div>
              </div>
              <p className="text-[13px] text-[#9f9f9f] line-clamp-2">{(p.bio as string) ?? ""}</p>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
