"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getTranslations } from "next-intl/server";

interface ActionResult {
  success: boolean;
  error?: string;
}

/**
 * The three admin-managed lists on this screen.
 *
 * "articleCategory" is the article category table. It has no approval flow —
 * only an admin creates one — so those rows are always approved and have no
 * parent.
 */
export type TaxonomyKind = "domain" | "specialty" | "articleCategory";

export interface TaxonomyRow {
  id: string;
  kind: TaxonomyKind;
  name: string;
  /** English display name; null until an admin fills it in (T79 follow-up). */
  nameEn: string | null;
  /** Parent treatment type for a specialty; null for a treatment type itself. */
  parentName: string | null;
  approved: boolean;
  addedBy: string;
  createdAt: string;
}

/**
 * Every treatment type and specialty in one table — therapist note T79.
 *
 * The two live in separate tables because a specialty belongs to a type, but
 * admin manages them as one list: the same approve / edit / delete decisions
 * apply to both, and a therapist proposing either during onboarding lands here
 * as "pending approval" (`is_active = false`).
 */
export async function fetchTaxonomy(): Promise<TaxonomyRow[]> {
  await requireAdmin();
  const admin = createAdminClient();

  const [{ data: domains }, { data: specialties }, { data: articleCategories }] = await Promise.all([
    admin
      .from("treatment_domains")
      .select("id, name, name_en, is_active, created_by, created_at")
      .order("created_at", { ascending: false }),
    admin
      .from("specialties")
      .select("id, name, name_en, domain_id, is_active, created_by, created_at")
      .order("created_at", { ascending: false }),
    admin
      .from("categories")
      .select("id, name, name_en, created_at")
      .order("created_at", { ascending: false }),
  ]);

  const domainNames = new Map(
    (domains ?? []).map((d) => [d.id as string, d.name as string])
  );

  const creatorIds = [
    ...new Set(
      [...(domains ?? []), ...(specialties ?? [])]
        .map((r) => r.created_by as string | null)
        .filter(Boolean) as string[]
    ),
  ];
  const creators = new Map<string, string>();
  if (creatorIds.length > 0) {
    const { data: users } = await admin
      .from("users")
      .select("id, full_name")
      .in("id", creatorIds);
    for (const u of users ?? []) {
      creators.set(u.id as string, (u.full_name as string) ?? "—");
    }
  }

  // A null creator means the row was seeded or created from the admin panel.
  const tLabels = await getTranslations("admin.categories");
  const addedBy = (id: string | null) =>
    id ? creators.get(id) ?? "—" : tLabels("addedByAdmin");

  const rows: TaxonomyRow[] = [
    ...(domains ?? []).map((d: Record<string, unknown>) => ({
      id: d.id as string,
      kind: "domain" as const,
      name: d.name as string,
      nameEn: (d.name_en as string) ?? null,
      parentName: null,
      approved: Boolean(d.is_active),
      addedBy: addedBy((d.created_by as string) ?? null),
      createdAt: d.created_at as string,
    })),
    ...(specialties ?? []).map((s: Record<string, unknown>) => ({
      id: s.id as string,
      kind: "specialty" as const,
      name: s.name as string,
      nameEn: (s.name_en as string) ?? null,
      parentName: domainNames.get(s.domain_id as string) ?? "—",
      approved: Boolean(s.is_active),
      addedBy: addedBy((s.created_by as string) ?? null),
      createdAt: s.created_at as string,
    })),
    ...(articleCategories ?? []).map((c: Record<string, unknown>) => ({
      id: c.id as string,
      kind: "articleCategory" as const,
      name: c.name as string,
      nameEn: (c.name_en as string) ?? null,
      // No parent and no approval queue — the table has neither column.
      parentName: null,
      approved: true,
      addedBy: tLabels("addedByAdmin"),
      createdAt: c.created_at as string,
    })),
  ];

  // Pending first — those are the rows that need a decision.
  return rows.sort(
    (a, b) =>
      Number(a.approved) - Number(b.approved) || b.createdAt.localeCompare(a.createdAt)
  );
}

function tableFor(kind: TaxonomyKind) {
  if (kind === "domain") return "treatment_domains";
  if (kind === "articleCategory") return "categories";
  return "specialties";
}

/** T79 — approve a type or specialty proposed during onboarding. */
export async function approveTaxonomyEntry(
  kind: TaxonomyKind,
  id: string
): Promise<ActionResult> {
  await requireAdmin();
  const t = await getTranslations("actionErrors");
  if (kind === "articleCategory") {
    return { success: false, error: t("notApplicableToCategories") };
  }
  const admin = createAdminClient();
  const { error } = await admin.from(tableFor(kind)).update({ is_active: true }).eq("id", id);
  if (error) return { success: false, error: t("approveGenericFailed") };
  return { success: true };
}

/** T79 — rename. The id is unchanged, so nothing referencing it breaks. */
export async function renameTaxonomyEntry(
  kind: TaxonomyKind,
  id: string,
  name: string,
  /** Optional English name; empty clears it and falls back to Hebrew. */
  nameEn?: string
): Promise<ActionResult> {
  await requireAdmin();
  const t = await getTranslations("actionErrors");
  const trimmed = name.trim();
  if (trimmed.length < 2) return { success: false, error: t("nameTooShort") };

  const admin = createAdminClient();
  const { error } = await admin
    .from(tableFor(kind))
    .update({ name: trimmed, ...(nameEn !== undefined ? { name_en: nameEn.trim() || null } : {}) })
    .eq("id", id);
  if (error) return { success: false, error: t("nameUpdateFailed") };
  return { success: true };
}

/**
 * T79 — delete.
 *
 * A treatment type in use by a practitioner block or a booking is refused
 * rather than cascaded: deleting it would silently strip those practitioners
 * of what they offer. Deactivating is the reversible alternative and is what
 * the message points at.
 */
export async function deleteTaxonomyEntry(
  kind: TaxonomyKind,
  id: string
): Promise<ActionResult> {
  await requireAdmin();
  const t = await getTranslations("actionErrors");
  const admin = createAdminClient();

  if (kind === "domain") {
    const [{ count: blocks }, { count: children }] = await Promise.all([
      admin
        .from("practitioner_treatment_types")
        .select("id", { count: "exact", head: true })
        .eq("domain_id", id),
      admin
        .from("specialties")
        .select("id", { count: "exact", head: true })
        .eq("domain_id", id),
    ]);
    if ((blocks ?? 0) > 0) {
      return { success: false, error: t("domainInUseDeactivateInstead") };
    }
    if ((children ?? 0) > 0) {
      return { success: false, error: t("removeChildSpecialtiesFirst") };
    }
  }

  if (kind === "articleCategory") {
    // Articles reference the category, so deleting one in use would either fail
    // on the foreign key or leave those articles uncategorised. Refused with a
    // message that says why, rather than a generic failure.
    const { count } = await admin
      .from("articles")
      .select("id", { count: "exact", head: true })
      .eq("category_id", id);
    if ((count ?? 0) > 0) {
      return { success: false, error: t("categoryInUseByArticles") };
    }
  }

  const { error } = await admin.from(tableFor(kind)).delete().eq("id", id);
  if (error) return { success: false, error: t("deleteFailed") };
  return { success: true };
}

/** T79 — deactivate without deleting; hides it everywhere but keeps references. */
export async function deactivateTaxonomyEntry(
  kind: TaxonomyKind,
  id: string
): Promise<ActionResult> {
  await requireAdmin();
  const t = await getTranslations("actionErrors");
  if (kind === "articleCategory") {
    return { success: false, error: t("notApplicableToCategories") };
  }
  const admin = createAdminClient();
  const { error } = await admin.from(tableFor(kind)).update({ is_active: false }).eq("id", id);
  if (error) return { success: false, error: t("deactivateFailed") };
  return { success: true };
}

/** T79 — admin can add entries directly, not only approve therapist proposals. */
export async function createTaxonomyEntry(input: {
  kind: TaxonomyKind;
  name: string;
  nameEn?: string;
  domainId?: string;
}): Promise<ActionResult & { id?: string }> {
  await requireAdmin();
  const t = await getTranslations("actionErrors");
  const name = input.name.trim();
  if (name.length < 2) return { success: false, error: t("nameTooShort") };
  if (input.kind === "specialty" && !input.domainId) {
    return { success: false, error: t("selectTreatmentDomain") };
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from(tableFor(input.kind))
    .select("id")
    .ilike("name", name)
    .limit(1);
  if (existing && existing.length > 0) {
    return { success: false, error: t("alreadyInList") };
  }

  const nameEn = input.nameEn?.trim() || null;
  // Article categories have neither a parent nor an active flag — the table
  // has no such columns, so sending them would fail the insert.
  const row =
    input.kind === "articleCategory"
      ? { name, name_en: nameEn }
      : input.kind === "domain"
        ? { name, name_en: nameEn, is_active: true }
        : { name, name_en: nameEn, domain_id: input.domainId, is_active: true };
  // The new id comes back so a caller (the therapist edit screen) can select
  // the entry it just created.
  const { data: created, error } = await admin
    .from(tableFor(input.kind))
    .insert(row)
    .select("id")
    .single();
  if (error || !created) return { success: false, error: t("addFailed") };
  return { success: true, id: created.id as string };
}

/** The parent options for adding a specialty. */
export async function fetchDomainOptions(): Promise<{ id: string; name: string }[]> {
  await requireAdmin();
  const admin = createAdminClient();
  const { data } = await admin
    .from("treatment_domains")
    .select("id, name")
    .eq("is_active", true)
    .order("name");
  return (data ?? []).map((d) => ({ id: d.id as string, name: d.name as string }));
}
