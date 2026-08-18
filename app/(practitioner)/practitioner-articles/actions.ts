"use server";

import { createClient } from "@/lib/supabase/server";
import { sanitizeArticleHtml } from "@/lib/utils/html-sanitize";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import { TAXONOMY_NAME_COLUMNS, localisedName, localisedNameMap } from "@/lib/taxonomy/localised";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface ArticleItem {
  id: string;
  title: string;
  content: string;
  categoryName: string;
  status: string;
  backgroundImageUrl: string;
  createdAt: string;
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

  const { data: articles } = await supabase
    .from("articles")
    .select("id, title, content, category_id, status, background_image_url, created_at")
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
    categoryName: categoryMap.get(a.category_id as string) ?? "",
    status: (a.status as string) ?? "draft",
    backgroundImageUrl: (a.background_image_url as string) ?? "",
    createdAt: (a.created_at as string) ?? "",
  }));
}

export async function createArticle(
  title: string,
  content: string,
  categoryId: string,
  backgroundImageUrl?: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  // Server-side validation: meaningful title + content (content is HTML).
  if (title.trim().length < 3 || title.length > 200) {
    return { success: false, error: t("articleTitleInvalid") };
  }
  if (content.replace(/<[^>]*>/g, "").trim().length < 20) {
    return { success: false, error: t("articleBodyTooShort") };
  }

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();

  if (!profile) return { success: false, error: t("profileNotFound") };

  // Generate slug from title
  const slug = title
    .toLowerCase()
    .replace(/[^\w\s\u0590-\u05FF]/g, "")
    .replace(/\s+/g, "-")
    .slice(0, 60) + "-" + Date.now().toString(36);

  const { error } = await supabase.from("articles").insert({
    title,
    // Sanitize before persisting — the client could bypass the TipTap toolbar
    // and post arbitrary HTML; sanitize allows only the tags StarterKit + Link
    // produce. See lib/utils/html-sanitize.ts.
    content: sanitizeArticleHtml(content),
    slug,
    category_id: categoryId || null,
    practitioner_id: profile.id,
    author_id: user.id,
    status: "submitted",
    background_image_url: backgroundImageUrl ?? null,
  });

  if (error) {
    console.error("Create article error:", error);
    return { success: false, error: t("articleCreateFailed") };
  }

  return { success: true };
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
