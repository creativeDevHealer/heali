"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLocale } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import { TAXONOMY_NAME_COLUMNS, localisedName, localisedNameMap } from "@/lib/taxonomy/localised";

export interface PublicArticle {
  id: string;
  title: string;
  content: string;
  slug: string;
  categoryName: string;
  /**
   * The category's Hebrew name, whatever language the page is in.
   *
   * The article page looks for practitioners whose treatment type matches the
   * category, and that match runs against the Hebrew column — so it needs the
   * Hebrew name even when the reader sees the English one.
   */
  categoryNameHe: string;
  authorName: string;
  backgroundImageUrl: string;
  createdAt: string;
}

/** Articles per page on /articles. Not exported: a "use server" file exports functions only. */
const ARTICLES_PAGE_SIZE = 12;

/**
 * The visitor's search text, made safe to put inside a PostgREST `.or()` filter.
 *
 * That filter is a small language of its own — commas separate conditions,
 * parentheses group them, `%`/`*` are wildcards — so raw text could rewrite the
 * query (`x%,status.neq.approved` is a condition, not a search). Only letters,
 * digits, spaces and the few marks that appear in names and Hebrew
 * abbreviations (hyphen, apostrophe, geresh, gershayim) are kept; everything
 * else becomes a space. The result is also quoted where it is used.
 */
function sanitizeSearch(raw: string | undefined): string {
  return (raw ?? "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}\s'\u05F3\u05F4-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export async function fetchPublicArticles(params?: {
  search?: string;
  categoryId?: string;
  page?: number;
  limit?: number;
}): Promise<{ articles: PublicArticle[]; total: number; page: number; totalPages: number }> {
  const supabase = await createClient();
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;
  const limit = Math.min(Math.max(Math.floor(params?.limit ?? ARTICLES_PAGE_SIZE), 1), 48);
  const page = Math.max(Math.floor(params?.page ?? 1), 1);
  const offset = (page - 1) * limit;

  let query = supabase
    .from("articles")
    .select(`
      id, title, content, slug, category_id, background_image_url, created_at, author_id
    `, { count: "exact" })
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  // Only a real id reaches the filter; anything else would be a query error.
  if (params?.categoryId && /^[0-9a-f-]{36}$/i.test(params.categoryId)) {
    query = query.eq("category_id", params.categoryId);
  }

  const search = sanitizeSearch(params?.search);
  if (search) {
    // PRD §11.1 — search covers the author's name too. Resolved to ids first,
    // among the authors of published articles only, so a patient who happens to
    // share the name can't crowd the real authors out of the id list.
    const { data: published } = await admin.from("articles").select("author_id").eq("status", "approved");
    const authorIds = [...new Set((published ?? []).map((a) => a.author_id as string).filter(Boolean))];
    let matchingAuthors: string[] = [];
    if (authorIds.length > 0) {
      const { data: authors } = await admin
        .from("users")
        .select("id")
        .in("id", authorIds)
        .ilike("full_name", `%${search}%`);
      matchingAuthors = (authors ?? []).map((u) => u.id as string);
    }
    const pattern = `"%${search}%"`;
    query = query.or(
      [
        `title.ilike.${pattern}`,
        `content.ilike.${pattern}`,
        ...(matchingAuthors.length > 0 ? [`author_id.in.(${matchingAuthors.join(",")})`] : []),
      ].join(",")
    );
  }

  const { data, count, error } = await query;
  // A page past the end (the list shrank since it was opened) is a range error
  // in PostgREST, not an empty page — start again from the first one.
  if (error?.code === "PGRST103" && page > 1) {
    return fetchPublicArticles({ ...params, page: 1 });
  }
  if (error) {
    console.error("[fetchPublicArticles] query failed:", error);
    return { articles: [], total: 0, page, totalPages: 0 };
  }

  // Fetch category names
  const catIds = [...new Set((data ?? []).map((a: Record<string, unknown>) => a.category_id as string).filter(Boolean))];
  let catMap = new Map<string, string>();
  let catHebrewMap = new Map<string, string>();
  if (catIds.length > 0) {
    const { data: cats } = await supabase
      .from("categories")
      .select(TAXONOMY_NAME_COLUMNS)
      .in("id", catIds);
    catMap = localisedNameMap(cats, locale);
    catHebrewMap = new Map((cats ?? []).map((c) => [c.id as string, c.name as string]));
  }

  // Fetch author names via admin client (authors may be admins or non-approved
  // practitioners with no anon read policy on users)
  const authorIds = [...new Set((data ?? []).map((a: Record<string, unknown>) => a.author_id as string).filter(Boolean))];
  let authorMap: Record<string, string> = {};
  if (authorIds.length > 0) {
    const { data: authors } = await admin.from("users").select("id, full_name").in("id", authorIds);
    authorMap = (authors ?? []).reduce((acc: Record<string, string>, u: { id: string; full_name: string }) => { acc[u.id] = u.full_name; return acc; }, {});
  }

  const articles: PublicArticle[] = (data ?? []).map((a: Record<string, unknown>) => {
    return {
      id: a.id as string,
      title: a.title as string,
      content: a.content as string,
      slug: a.slug as string,
      categoryName: catMap.get(a.category_id as string) ?? "",
      categoryNameHe: catHebrewMap.get(a.category_id as string) ?? "",
      authorName: authorMap[a.author_id as string] ?? "",
      backgroundImageUrl: (a.background_image_url as string) ?? "",
      createdAt: a.created_at as string,
    };
  });

  const total = count ?? 0;
  return { articles, total, page, totalPages: Math.ceil(total / limit) };
}

export async function fetchArticleBySlug(slug: string): Promise<PublicArticle | null> {
  const supabase = await createClient();
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;

  const { data, error } = await supabase
    .from("articles")
    .select(`
      id, title, content, slug, category_id, background_image_url, created_at, author_id
    `)
    .eq("slug", slug)
    .eq("status", "approved")
    .single();

  if (error || !data) return null;

  let categoryName = "";
  let categoryNameHe = "";
  if (data.category_id) {
    const { data: cat } = await supabase
      .from("categories")
      .select("name, name_en")
      .eq("id", data.category_id)
      .single();
    categoryName = cat ? localisedName(cat, locale) : "";
    categoryNameHe = cat?.name ?? "";
  }

  // Fetch author name via admin client (authors may be admins or non-approved
  // practitioners with no anon read policy on users)
  let authorName = "";
  if (data.author_id) {
    const { data: author } = await admin.from("users").select("full_name").eq("id", data.author_id).single();
    authorName = author?.full_name ?? "";
  }

  return {
    id: data.id,
    title: data.title,
    content: data.content,
    slug: data.slug,
    categoryName,
    categoryNameHe,
    authorName,
    backgroundImageUrl: data.background_image_url ?? "",
    createdAt: data.created_at,
  };
}

export async function fetchArticleCategories() {
  const supabase = await createClient();
  const locale = (await getLocale()) as Locale;
  // Ordered by the Hebrew name so the list stays stable in both languages.
  const { data } = await supabase
    .from("categories")
    .select(TAXONOMY_NAME_COLUMNS)
    .order("name");
  // The filter still selects by id; only the label follows the reader.
  return (data ?? []).map((c) => ({ id: c.id as string, name: localisedName(c, locale) }));
}
