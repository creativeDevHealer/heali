"use server";

import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { logAdminAction } from "@/lib/admin/audit";
import { sanitizeArticleHtml } from "@/lib/utils/html-sanitize";
import { TAXONOMY_NAME_COLUMNS, localisedName, localisedNameMap } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import {
  articleBodyValid,
  articleTitleValid,
  isAllowedArticleImageUrl,
  makeArticleSlug,
  parseArticleRevision,
  type ArticleRevision,
} from "@/lib/articles/validation";

/**
 * Admin article management — Figma §37, PRD §11.2.
 *
 * Every write used to go straight from the browser and toast success whatever
 * came back. These run as the service role after `requireAdmin()`, return the
 * error when there is one, and leave a row in the admin audit log.
 */

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface AdminArticle {
  id: string;
  title: string;
  content: string;
  status: string;
  categoryId: string;
  categoryName: string;
  practitionerId: string;
  authorName: string;
  backgroundImageUrl: string;
  createdAt: string;
  /** An edit to the live version, waiting for a decision here. */
  pendingRevision: ArticleRevision | null;
}

export interface AdminArticlesData {
  articles: AdminArticle[];
  categories: { id: string; name: string }[];
  practitioners: { id: string; name: string }[];
}

export interface AdminArticleInput {
  title: string;
  content: string;
  categoryId: string;
  practitionerId: string;
  backgroundImageUrl: string | null;
}

export async function fetchAdminArticles(): Promise<AdminArticlesData> {
  await requireAdmin();
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;

  // `*` so `pending_revision` is read without naming a column a database
  // before the content migration doesn't have.
  const [articlesRes, { data: categoryRows }, { data: pracs }] = await Promise.all([
    admin
      .from("articles")
      .select("*, users!author_id(full_name)")
      .order("created_at", { ascending: false }),
    admin.from("categories").select(TAXONOMY_NAME_COLUMNS).order("name"),
    admin
      .from("practitioner_profiles")
      .select("id, users!inner(full_name)")
      .eq("verification_status", "approved"),
  ]);
  if (articlesRes.error) {
    console.error("[fetchAdminArticles] query failed:", articlesRes.error);
    throw new Error("articles_load_failed");
  }

  const categoryNames = localisedNameMap(categoryRows ?? [], locale);
  const articles: AdminArticle[] = ((articlesRes.data ?? []) as Record<string, unknown>[]).map((a) => {
    const author = a.users as { full_name: string } | null;
    return {
      id: a.id as string,
      title: (a.title as string) ?? "",
      content: (a.content as string) ?? "",
      status: (a.status as string) ?? "draft",
      categoryId: (a.category_id as string) ?? "",
      categoryName: categoryNames.get(a.category_id as string) ?? "",
      practitionerId: (a.practitioner_id as string) ?? "",
      authorName: author?.full_name ?? "",
      backgroundImageUrl: (a.background_image_url as string) ?? "",
      createdAt: a.created_at as string,
      pendingRevision: parseArticleRevision(a.pending_revision),
    };
  });

  // The picker stores the id; only its label follows the reader.
  const categories = (categoryRows ?? []).map((c) => ({ id: c.id as string, name: localisedName(c, locale) }));
  const practitioners = ((pracs ?? []) as Record<string, unknown>[]).map((p) => ({
    id: p.id as string,
    name: (p.users as { full_name: string } | null)?.full_name ?? "",
  }));

  return { articles, categories, practitioners };
}

/** Shared by create and edit. Returns the row values, or the error to show. */
async function articleRow(
  input: AdminArticleInput
): Promise<{ ok: true; row: Record<string, unknown> } | { ok: false; error: string }> {
  const t = await getTranslations("actionErrors");
  const tPlus = await getTranslations("contentPlus.articles");
  if (!articleTitleValid(input.title)) return { ok: false, error: t("articleTitleInvalid") };
  if (!articleBodyValid(input.content)) return { ok: false, error: t("articleBodyTooShort") };
  const image = input.backgroundImageUrl?.trim() || null;
  if (image && !isAllowedArticleImageUrl(image)) return { ok: false, error: tPlus("imageUploadFailed") };
  return {
    ok: true,
    row: {
      title: input.title.trim(),
      // Sanitised on save as well as on render (see lib/utils/html-sanitize.ts).
      content: sanitizeArticleHtml(input.content),
      category_id: input.categoryId || null,
      practitioner_id: input.practitionerId || null,
      background_image_url: image,
    },
  };
}

/** Admin-written articles are published at once — admin is the approver. */
export async function adminCreateArticle(input: AdminArticleInput): Promise<ActionResult> {
  const adminUser = await requireAdmin();
  const t = await getTranslations("actionErrors");
  const checked = await articleRow(input);
  if (!checked.ok) return { success: false, error: checked.error };

  const title = checked.row.title as string;
  const { data, error } = await createAdminClient()
    .from("articles")
    .insert({
      ...checked.row,
      slug: makeArticleSlug(title),
      author_id: adminUser.id,
      status: "approved",
    })
    .select("id")
    .single();
  if (error || !data) {
    console.error("[adminCreateArticle] insert failed:", error);
    return { success: false, error: t("articleCreateFailed") };
  }

  await logAdminAction({
    adminId: adminUser.id,
    entityType: "article",
    entityId: data.id as string,
    action: "create",
    details: { title },
  });
  return { success: true };
}

/**
 * Admin edit — applies at once, whatever the status: the admin is the one who
 * would approve it. If the author had an edit waiting, the form was opened on
 * that edit, so saving it publishes the admin's version of it and the waiting
 * edit is cleared.
 */
export async function adminUpdateArticle(
  articleId: string,
  input: AdminArticleInput
): Promise<ActionResult> {
  const adminUser = await requireAdmin();
  const tPlus = await getTranslations("contentPlus.articles");
  const checked = await articleRow(input);
  if (!checked.ok) return { success: false, error: checked.error };

  const admin = createAdminClient();
  const { data: before } = await admin.from("articles").select("*").eq("id", articleId).maybeSingle();
  if (!before) return { success: false, error: tPlus("articleNotFound") };

  const { error } = await admin
    .from("articles")
    .update({
      ...checked.row,
      ...("pending_revision" in before ? { pending_revision: null } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", articleId);
  if (error) {
    console.error("[adminUpdateArticle] update failed:", error);
    return { success: false, error: tPlus("updateFailed") };
  }

  await logAdminAction({
    adminId: adminUser.id,
    entityType: "article",
    entityId: articleId,
    action: "edit",
    details: {
      title: checked.row.title as string,
      previousTitle: (before.title as string) ?? null,
      hadPendingRevision: Boolean(before.pending_revision),
    },
  });
  return { success: true };
}

/**
 * Approve — a new article goes live; on a live article with a waiting edit, the
 * edit replaces the published text.
 *
 * The revision is only applied to a row that is already approved: that is the
 * only state in which the author's edit action writes one, so a revision on any
 * other row isn't something the admin was shown.
 */
export async function approveArticle(articleId: string): Promise<ActionResult> {
  const adminUser = await requireAdmin();
  const tPlus = await getTranslations("contentPlus.articles");
  const admin = createAdminClient();

  const { data: article } = await admin.from("articles").select("*").eq("id", articleId).maybeSingle();
  if (!article) return { success: false, error: tPlus("articleNotFound") };

  const revision = article.status === "approved" ? parseArticleRevision(article.pending_revision) : null;
  // The category was picked when the edit was made; it may have been deleted
  // since (only `category_id` blocks a category's deletion, not a revision).
  let revisionCategoryId = revision?.categoryId ?? null;
  if (revisionCategoryId) {
    const { data: category } = await admin.from("categories").select("id").eq("id", revisionCategoryId).maybeSingle();
    if (!category) revisionCategoryId = null;
  }
  const update: Record<string, unknown> = {
    status: "approved",
    updated_at: new Date().toISOString(),
    ...("pending_revision" in article ? { pending_revision: null } : {}),
    ...(revision
      ? {
          title: revision.title,
          content: sanitizeArticleHtml(revision.content),
          category_id: revisionCategoryId,
          background_image_url: revision.backgroundImageUrl,
        }
      : {}),
  };

  const { error } = await admin.from("articles").update(update).eq("id", articleId);
  if (error) {
    console.error("[approveArticle] update failed:", error);
    return { success: false, error: tPlus("approveFailed") };
  }

  await logAdminAction({
    adminId: adminUser.id,
    entityType: "article",
    entityId: articleId,
    action: revision ? "approve_revision" : "approve",
    details: { title: revision?.title ?? (article.title as string) },
  });
  return { success: true };
}

/**
 * Reject — a new article stays off the site; a waiting edit to a live article is
 * dropped and the published text stays as it is.
 */
export async function rejectArticle(articleId: string): Promise<ActionResult> {
  const adminUser = await requireAdmin();
  const tPlus = await getTranslations("contentPlus.articles");
  const admin = createAdminClient();

  const { data: article } = await admin.from("articles").select("*").eq("id", articleId).maybeSingle();
  if (!article) return { success: false, error: tPlus("articleNotFound") };

  const revision = article.status === "approved" ? parseArticleRevision(article.pending_revision) : null;
  const now = new Date().toISOString();
  const { error } = revision
    ? await admin.from("articles").update({ pending_revision: null, updated_at: now }).eq("id", articleId)
    : await admin.from("articles").update({ status: "rejected", updated_at: now }).eq("id", articleId);
  if (error) {
    console.error("[rejectArticle] update failed:", error);
    return { success: false, error: tPlus("rejectFailed") };
  }

  await logAdminAction({
    adminId: adminUser.id,
    entityType: "article",
    entityId: articleId,
    action: revision ? "reject_revision" : "reject",
    details: { title: (article.title as string) ?? null, revisionTitle: revision?.title ?? null },
  });
  return { success: true };
}

export async function adminDeleteArticle(articleId: string): Promise<ActionResult> {
  const adminUser = await requireAdmin();
  const t = await getTranslations("actionErrors");
  const { data, error } = await createAdminClient()
    .from("articles")
    .delete()
    .eq("id", articleId)
    .select("id, title");
  if (error || !data || data.length === 0) {
    if (error) console.error("[adminDeleteArticle] delete failed:", error);
    return { success: false, error: t("articleDeleteFailed") };
  }

  await logAdminAction({
    adminId: adminUser.id,
    entityType: "article",
    entityId: articleId,
    action: "delete",
    details: { title: (data[0].title as string) ?? null },
  });
  return { success: true };
}
