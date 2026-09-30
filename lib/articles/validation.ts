/**
 * The rules an article has to meet, shared by the therapist's and the admin's
 * server actions so the two editors can't drift apart. Pure functions.
 */

export const ARTICLE_TITLE_MIN = 3;
export const ARTICLE_TITLE_MAX = 200;
/** Visible text, tags stripped — the editor's empty state is `<p></p>`. */
export const ARTICLE_BODY_MIN = 20;

export function articleTitleValid(title: string): boolean {
  const trimmed = title.trim();
  return trimmed.length >= ARTICLE_TITLE_MIN && trimmed.length <= ARTICLE_TITLE_MAX;
}

export function articleBodyValid(html: string): boolean {
  return html.replace(/<[^>]*>/g, "").trim().length >= ARTICLE_BODY_MIN;
}

/**
 * The image must be one of ours — an upload from /api/upload-article-image, or
 * any other public object in this project's storage. `next/image` refuses a host
 * that isn't configured, so a foreign URL would take the article page down, not
 * just miss its picture.
 */
export function isAllowedArticleImageUrl(url: string): boolean {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");
  if (!base) return false;
  return url.startsWith(`${base}/storage/v1/object/public/`);
}

/** URL slug from the title, made unique with a time suffix. Hebrew is kept. */
export function makeArticleSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^\w\s֐-׿]/g, "")
      .replace(/\s+/g, "-")
      .slice(0, 60) +
    "-" +
    Date.now().toString(36)
  );
}

/**
 * An edit held for approval while the approved version stays live — see
 * `articles.pending_revision` in db/migrations/2026-10-content.sql.
 */
export interface ArticleRevision {
  title: string;
  content: string;
  categoryId: string | null;
  backgroundImageUrl: string | null;
  submittedAt: string;
}

/** Stored shape → app shape. Anything malformed reads as "no revision". */
export function parseArticleRevision(value: unknown): ArticleRevision | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.title !== "string" || typeof v.content !== "string") return null;
  return {
    title: v.title,
    content: v.content,
    categoryId: typeof v.category_id === "string" ? v.category_id : null,
    backgroundImageUrl: typeof v.background_image_url === "string" ? v.background_image_url : null,
    submittedAt: typeof v.submitted_at === "string" ? v.submitted_at : "",
  };
}

/** App shape → stored shape. */
export function serializeArticleRevision(revision: ArticleRevision): Record<string, string | null> {
  return {
    title: revision.title,
    content: revision.content,
    category_id: revision.categoryId,
    background_image_url: revision.backgroundImageUrl,
    submitted_at: revision.submittedAt,
  };
}
