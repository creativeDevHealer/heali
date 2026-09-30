"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sanitizeArticleHtml } from "@/lib/utils/html-sanitize";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import { TAXONOMY_NAME_COLUMNS, localisedName, localisedNameMap } from "@/lib/taxonomy/localised";
import { isMissingColumnError } from "@/lib/supabase/schema-errors";
import {
  articleBodyValid,
  articleTitleValid,
  isAllowedArticleImageUrl,
  makeArticleSlug,
  parseArticleRevision,
  serializeArticleRevision,
  type ArticleRevision,
} from "@/lib/articles/validation";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface ArticleItem {
  id: string;
  title: string;
  content: string;
  categoryId: string;
  categoryName: string;
  status: string;
  backgroundImageUrl: string;
  createdAt: string;
  /**
   * PRD §11.2 — "the writer can edit and delete their articles". An article an
   * admin wrote and attributed to this therapist is listed here too, but it is
   * the admin's to change.
   */
  isAuthor: boolean;
  /** An edit to the live version, waiting for admin approval. */
  pendingRevision: ArticleRevision | null;
  /**
   * Whether an edit to this live article can wait beside it — false until the
   * content migration has run, when an edit takes it offline until re-approved.
   */
  canHoldRevision: boolean;
}

export interface ArticleInput {
  title: string;
  content: string;
  categoryId: string;
  backgroundImageUrl?: string | null;
}

export async function fetchMyArticles(): Promise<ArticleItem[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  // Get practitioner profile ID
  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();

  if (!profile) return [];

  // `*` so `pending_revision` is read without naming a column a database
  // before the content migration doesn't have.
  const { data: articles } = await supabase
    .from("articles")
    .select("*")
    .eq("practitioner_id", profile.id)
    .order("created_at", { ascending: false });

  if (!articles) return [];

  // Fetch category names
  const categoryIds = [...new Set(articles.map((a: Record<string, unknown>) => a.category_id as string).filter(Boolean))];
  const locale = (await getLocale()) as Locale;
  let categoryMap = new Map<string, string>();
  if (categoryIds.length > 0) {
    const { data: cats } = await supabase
      .from("categories")
      .select(TAXONOMY_NAME_COLUMNS)
      .in("id", categoryIds);
    categoryMap = localisedNameMap(cats, locale);
  }

  return articles.map((a: Record<string, unknown>) => ({
    id: a.id as string,
    title: (a.title as string) ?? "",
    content: (a.content as string) ?? "",
    categoryId: (a.category_id as string) ?? "",
    categoryName: categoryMap.get(a.category_id as string) ?? "",
    status: (a.status as string) ?? "draft",
    backgroundImageUrl: (a.background_image_url as string) ?? "",
    createdAt: (a.created_at as string) ?? "",
    isAuthor: a.author_id === user.id,
    pendingRevision: parseArticleRevision(a.pending_revision),
    canHoldRevision: "pending_revision" in a,
  }));
}

/**
 * The checks every write runs, in the caller's language. Returns the cleaned
 * values, or the error to show.
 */
async function validateArticleInput(
  input: ArticleInput
): Promise<{ ok: true; value: Required<ArticleInput> } | { ok: false; error: string }> {
  const t = await getTranslations("actionErrors");
  const tPlus = await getTranslations("contentPlus.articles");
  // Server-side validation: meaningful title + content (content is HTML).
  if (!articleTitleValid(input.title)) return { ok: false, error: t("articleTitleInvalid") };
  if (!articleBodyValid(input.content)) return { ok: false, error: t("articleBodyTooShort") };
  const image = input.backgroundImageUrl?.trim() || null;
  if (image && !isAllowedArticleImageUrl(image)) return { ok: false, error: tPlus("imageUploadFailed") };
  return {
    ok: true,
    value: {
      title: input.title.trim(),
      // Sanitize before persisting — the client could bypass the TipTap toolbar
      // and post arbitrary HTML; sanitize allows only the tags StarterKit + Link
      // produce. See lib/utils/html-sanitize.ts.
      content: sanitizeArticleHtml(input.content),
      categoryId: input.categoryId || "",
      backgroundImageUrl: image,
    },
  };
}

export async function createArticle(input: ArticleInput): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const checked = await validateArticleInput(input);
  if (!checked.ok) return { success: false, error: checked.error };
  const { title, content, categoryId, backgroundImageUrl } = checked.value;

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();

  if (!profile) return { success: false, error: t("profileNotFound") };

  const { error } = await supabase.from("articles").insert({
    title,
    content,
    slug: makeArticleSlug(title),
    category_id: categoryId || null,
    practitioner_id: profile.id,
    author_id: user.id,
    status: "submitted",
    background_image_url: backgroundImageUrl,
  });

  if (error) {
    console.error("Create article error:", error);
    return { success: false, error: t("articleCreateFailed") };
  }

  return { success: true };
}

/**
 * Edit an article — PRD §11.2: "the writer can edit their articles" and "all
 * published content requires admin approval for later changes".
 *
 * - Not live yet (draft / submitted / rejected): the row itself is updated and
 *   goes (back) to 'submitted' for approval.
 * - Live (approved): the edit is held in `pending_revision` and the approved
 *   version STAYS on the site until an admin approves the change. Taking a
 *   published article offline for a typo fix would break every link to it and
 *   drop it from search engines for as long as the review takes.
 *
 * Before the content migration has run there is nowhere to hold a revision, so
 * a live article falls back to the old rule: updated in place and hidden until
 * re-approved (`mode: "resubmitted"`), which still never publishes an
 * unreviewed change.
 *
 * Author only: the check is explicit here and the write uses the service role,
 * since RLS doesn't let an author update an approved row at all.
 */
export async function updateArticle(
  articleId: string,
  input: ArticleInput
): Promise<ActionResult & { mode?: "revision" | "resubmitted" }> {
  const t = await getTranslations("actionErrors");
  const tPlus = await getTranslations("contentPlus.articles");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const checked = await validateArticleInput(input);
  if (!checked.ok) return { success: false, error: checked.error };
  const { title, content, categoryId, backgroundImageUrl } = checked.value;

  const admin = createAdminClient();
  const { data: article } = await admin
    .from("articles")
    .select("*")
    .eq("id", articleId)
    .maybeSingle();
  if (!article) return { success: false, error: tPlus("articleNotFound") };
  if (article.author_id !== user.id) return { success: false, error: tPlus("notAuthor") };

  const now = new Date().toISOString();
  let hasRevisionColumn = "pending_revision" in article;

  if (article.status === "approved" && hasRevisionColumn) {
    const revision: ArticleRevision = {
      title,
      content,
      categoryId: categoryId || null,
      backgroundImageUrl,
      submittedAt: now,
    };
    const { error } = await admin
      .from("articles")
      .update({ pending_revision: serializeArticleRevision(revision), updated_at: now })
      .eq("id", articleId)
      .eq("author_id", user.id);
    if (!error) return { success: true, mode: "revision" };
    if (!isMissingColumnError(error)) {
      console.error("[updateArticle] revision save failed:", error);
      return { success: false, error: tPlus("updateFailed") };
    }
    // The column vanished between the read and the write — fall through.
    hasRevisionColumn = false;
  }

  const { error } = await admin
    .from("articles")
    .update({
      title,
      content,
      category_id: categoryId || null,
      background_image_url: backgroundImageUrl,
      status: "submitted",
      // The row itself now carries the latest text; a revision held from an
      // earlier edit would otherwise be applied over it on approval.
      ...(hasRevisionColumn ? { pending_revision: null } : {}),
      updated_at: now,
    })
    .eq("id", articleId)
    .eq("author_id", user.id);
  if (error) {
    console.error("[updateArticle] update failed:", error);
    return { success: false, error: tPlus("updateFailed") };
  }
  return { success: true, mode: "resubmitted" };
}

export async function deleteArticle(articleId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("unauthorized") };

  // Authors can only delete their own articles. Admins go through a
  // separate admin route, so this is a strict author-only check.
  const { data, error } = await supabase
    .from("articles")
    .delete()
    .eq("id", articleId)
    .eq("author_id", user.id)
    .select("id")
    .maybeSingle();

  if (error) return { success: false, error: t("articleDeleteFailed") };
  if (!data) return { success: false, error: t("unauthorized") };
  return { success: true };
}

export async function fetchCategories() {
  const supabase = await createClient();
  const locale = (await getLocale()) as Locale;
  // Ordered by the Hebrew name so the list is stable in both languages; the
  // picker still stores the id, only the label follows the reader.
  const { data } = await supabase
    .from("categories")
    .select(TAXONOMY_NAME_COLUMNS)
    .order("name");
  return (data ?? []).map((c) => ({ id: c.id as string, name: localisedName(c, locale) }));
}
