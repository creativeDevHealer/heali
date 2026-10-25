"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getLocale, getTranslations } from "next-intl/server";
import type { OutcomeReport } from "@/lib/bookings/lifecycle";
import type { Locale } from "@/i18n/request";
import { idListOf } from "@/lib/packages/track-packages";
import { fetchTrackPackageCatalogue, namedPackages } from "@/lib/packages/track-request";

/**
 * Admin Pending Approvals — therapist notes #73–#75.
 *
 * One real-time action queue for everything waiting on admin. The note lists
 * seven categories. "Monthly receipts" are the therapists' uploaded receipts
 * (client notes 2026-10-25). A category with nothing waiting is returned with a
 * zero count rather than hidden, because #75 is explicit that a category
 * showing 0 still shows.
 */
export type PendingCategory =
  | "new_therapist"
  | "certification"
  | "client_invoice"
  | "profile_change"
  | "article"
  | "monthly_receipt"
  | "review"
  // Terms §6.2 / Agreement §7.2, §8.2 — a therapist's attendance or no-show
  // report, or a late cancellation, waiting for an admin before it counts.
  | "outcome_report";

export interface PendingItem {
  id: string;
  category: PendingCategory;
  /** What is pending, in words — the "Item" column. */
  label: string;
  therapistName: string;
  therapistId: string | null;
  createdAt: string;
  /** Where the admin goes to act on it. */
  href: string;
}

export interface PendingQueue {
  items: PendingItem[];
  counts: Record<PendingCategory, number>;
  total: number;
}

/**
 * Category label keys, resolved through `actionLabels` at render time.
 *
 * Not exported: a "use server" module may only export async functions, and a
 * const export here is a build error waiting to happen.
 */
const CATEGORY_LABEL_KEYS: Record<PendingCategory, string> = {
  new_therapist: "pendingNewTherapist",
  certification: "pendingCertification",
  client_invoice: "pendingClientInvoice",
  profile_change: "pendingProfileChange",
  article: "pendingArticle",
  monthly_receipt: "pendingMonthlyReceipt",
  review: "pendingReview",
  // Lives in `bookingLifecycle.pending`, not `actionLabels`.
  outcome_report: "categoryOutcomeReport",
};

/**
 * Articles waiting on an admin: new submissions, and edits to a live article
 * held in `pending_revision` while the approved text stays up (PRD §11.2).
 * Before the content migration adds that column, just the submissions.
 */
async function pendingArticles(admin: ReturnType<typeof createAdminClient>) {
  const withRevisions = await admin
    .from("articles")
    .select("id, title, author_id, created_at")
    .or("status.eq.submitted,pending_revision.not.is.null")
    .order("created_at", { ascending: true });
  if (!withRevisions.error) return withRevisions;
  return admin
    .from("articles")
    .select("id, title, author_id, created_at")
    .eq("status", "submitted")
    .order("created_at", { ascending: true });
}

export async function fetchPendingQueue(): Promise<PendingQueue> {
  const t = await getTranslations("actionLabels");
  const tPlus = await getTranslations("adminPlus");
  const tLife = await getTranslations("bookingLifecycle.pending");
  const tReceipts = await getTranslations("adminReceipts");
  const tTrack = await getTranslations("packageTrack");
  await requireAdmin();
  const admin = createAdminClient();

  const [therapistsRes, blocksRes, articlesRes, reviewsRes, outcomesRes] = await Promise.all([
    admin
      .from("practitioner_profiles")
      // `*` for submitted_at, which the 2026-10 practitioner migration adds.
      .select("*")
      .in("verification_status", ["submitted", "pending_approval"])
      .order("created_at", { ascending: true }),
    admin
      .from("practitioner_treatment_types")
      .select(`
        id, practitioner_id, custom_domain_name, certificate_url, invoice_urls, created_at,
        practitioner_profiles!inner ( display_name )
      `)
      .eq("status", "pending")
      .order("created_at", { ascending: true }),
    pendingArticles(admin),
    admin
      .from("reviews")
      .select("id, booking_id, rating, created_at")
      .eq("status", "submitted")
      .order("created_at", { ascending: true }),
    admin
      .from("bookings")
      .select(`
        id, practitioner_id, outcome_report, outcome_reported_at, scheduled_date,
        practitioner_profiles!inner ( display_name ),
        users!patient_id ( full_name )
      `)
      .eq("outcome_review_status", "pending")
      .order("outcome_reported_at", { ascending: true }),
  ]);

  const items: PendingItem[] = [];

  for (const therapist of therapistsRes.data ?? []) {
    items.push({
      id: therapist.id as string,
      category: "new_therapist",
      label: t("pendingNewRegistration"),
      therapistName: (therapist.display_name as string) ?? "",
      therapistId: therapist.id as string,
      // How long they have been waiting counts from submission, not sign-up.
      createdAt: ((therapist.submitted_at as string | null) ?? therapist.created_at) as string,
      href: `/admin/practitioners/${therapist.id}`,
    });
  }

  // A treatment-type block carries its own certificate and invoices, so one
  // pending block can surface in up to three categories (#75).
  for (const b of blocksRes.data ?? []) {
    const profile = b.practitioner_profiles as unknown as { display_name: string | null };
    const name = profile?.display_name ?? "";
    const base = {
      therapistName: name,
      therapistId: b.practitioner_id as string,
      createdAt: b.created_at as string,
      // Straight to the block-review panel on the therapist page.
      href: `/admin/practitioners/${b.practitioner_id}#treatment-types`,
    };
    const before = items.length;
    if (b.certificate_url) {
      items.push({ ...base, id: `${b.id}:cert`, category: "certification", label: t("pendingNewCertificate") });
    }
    const invoices = (b.invoice_urls as string[]) ?? [];
    if (invoices.length > 0) {
      items.push({
        ...base,
        id: `${b.id}:inv`,
        category: "client_invoice",
        label: t("pendingInvoiceCount", { count: invoices.length }),
      });
    }
    if (b.custom_domain_name) {
      items.push({
        ...base,
        id: `${b.id}:type`,
        category: "profile_change",
        label: t("pendingNewDomain", { name: b.custom_domain_name as string }),
      });
    }
    // A block with none of the three (an existing type re-submitted with a new
    // price, say) still waits on admin, so it must still show up.
    if (items.length === before) {
      items.push({
        ...base,
        id: `${b.id}:block`,
        category: "profile_change",
        label: tPlus("pending.treatmentTypeBlock"),
      });
    }
  }

  // Agreement §3.1 — a therapist asked to join the packages track and Heali
  // hasn't approved it yet. Read on its own so a database before the tracks
  // migration just shows none.
  //
  // Client notes 2026-10-25 — the item names the packages the request is for,
  // and a therapist already on the track who asks for more packages is a
  // request too. `*` so a database before the request migration reads as
  // requests that name nothing (the label then stays the generic one).
  const [{ data: trackRequests }, { data: onTrack }] = await Promise.all([
    admin
      .from("practitioner_profiles")
      .select("*")
      .eq("package_model_enabled", true)
      .eq("package_track_approved", false),
    admin
      .from("practitioner_profiles")
      .select("*")
      .eq("package_model_enabled", true)
      .eq("package_track_approved", true),
  ]);
  const additionalRequests = (onTrack ?? [])
    .map((p) => {
      const approvedIds = idListOf(p.approved_package_ids);
      // Only where Heali recorded an approval to compare against.
      const extra = approvedIds.length > 0
        ? idListOf(p.requested_package_ids).filter((id) => !approvedIds.includes(id))
        : [];
      return { profile: p, extra };
    })
    .filter((r) => r.extra.length > 0);
  const anyPackageIds =
    additionalRequests.length > 0 || (trackRequests ?? []).some((p) => idListOf(p.requested_package_ids).length > 0);
  const catalogue = anyPackageIds ? await fetchTrackPackageCatalogue((await getLocale()) as Locale) : [];
  const packageNames = (ids: string[]) => namedPackages(ids, catalogue).map((p) => p.name).join(", ");

  for (const p of trackRequests ?? []) {
    const requested = packageNames(idListOf(p.requested_package_ids));
    items.push({
      id: `${p.id}:package-track`,
      category: "profile_change",
      label: requested
        ? tTrack("pendingRequestWithPackages", { packages: requested })
        : tPlus("pending.packageTrackRequest"),
      therapistName: (p.display_name as string) ?? "",
      therapistId: p.id as string,
      createdAt: p.updated_at as string,
      href: `/admin/practitioners/${p.id}`,
    });
  }
  for (const { profile: p, extra } of additionalRequests) {
    const requested = packageNames(extra);
    // A package deleted from the catalogue since leaves nothing to approve.
    if (!requested) continue;
    items.push({
      id: `${p.id}:package-track`,
      category: "profile_change",
      label: tTrack("pendingAdditionalPackages", { packages: requested }),
      therapistName: (p.display_name as string) ?? "",
      therapistId: p.id as string,
      createdAt: p.updated_at as string,
      href: `/admin/practitioners/${p.id}`,
    });
  }

  const authorIds = [...new Set((articlesRes.data ?? []).map((a) => a.author_id).filter(Boolean))] as string[];
  const authorNames: Record<string, string> = {};
  if (authorIds.length > 0) {
    const { data: authors } = await admin.from("users").select("id, full_name").in("id", authorIds);
    for (const a of authors ?? []) authorNames[a.id as string] = (a.full_name as string) ?? "";
  }
  for (const a of articlesRes.data ?? []) {
    items.push({
      id: a.id as string,
      category: "article",
      label: t("pendingArticleTitled", { title: a.title as string }),
      therapistName: authorNames[a.author_id as string] ?? "",
      therapistId: null,
      createdAt: a.created_at as string,
      href: "/admin/articles",
    });
  }

  for (const r of reviewsRes.data ?? []) {
    items.push({
      id: r.id as string,
      category: "review",
      label: t("pendingReviewStars", { rating: r.rating as number }),
      therapistName: "",
      therapistId: null,
      createdAt: r.created_at as string,
      href: "/admin/reviews",
    });
  }

  for (const b of outcomesRes.data ?? []) {
    const profile = b.practitioner_profiles as unknown as { display_name: string | null } | null;
    const patient = b.users as unknown as { full_name: string | null } | null;
    items.push({
      id: `${b.id}:outcome`,
      category: "outcome_report",
      label: tLife(`item.${b.outcome_report as OutcomeReport}`, {
        patient: patient?.full_name ?? "",
        date: b.scheduled_date as string,
      }),
      therapistName: profile?.display_name ?? "",
      therapistId: b.practitioner_id as string,
      createdAt: (b.outcome_reported_at as string) ?? "",
      // Reviewed in the section at the top of this same page.
      href: "/admin/pending#outcome-reports",
    });
  }

  // Client notes 2026-10-25 — "Monthly receipts" finally has storage: a
  // therapist's uploaded receipt waiting for an admin to check it. Read on its
  // own so a database before the receipts migration just shows none.
  const { data: receipts } = await admin
    .from("practitioner_receipts")
    .select("id, practitioner_id, period_start, submitted_at, practitioner_profiles!inner ( display_name )")
    .eq("status", "submitted");
  const receiptDateLocale = (await getLocale()) === "he" ? "he-IL" : "en-GB";
  for (const r of receipts ?? []) {
    const profile = r.practitioner_profiles as unknown as { display_name: string | null } | null;
    const [year, month] = String(r.period_start).split("-").map(Number);
    const period = new Date(year, (month || 1) - 1, 1).toLocaleDateString(receiptDateLocale, {
      month: "long",
      year: "numeric",
    });
    items.push({
      id: `${r.id}:receipt`,
      category: "monthly_receipt",
      label: tReceipts("pendingItem", { period }),
      therapistName: profile?.display_name ?? "",
      therapistId: r.practitioner_id as string,
      createdAt: r.submitted_at as string,
      href: "/admin/invoices",
    });
  }

  // #75 — oldest first, so the longest-waiting item is at the top.
  items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const counts = {
    new_therapist: 0,
    certification: 0,
    client_invoice: 0,
    profile_change: 0,
    article: 0,
    monthly_receipt: 0,
    review: 0,
    outcome_report: 0,
  } as Record<PendingCategory, number>;
  for (const item of items) counts[item.category]++;

  return { items, counts, total: items.length };
}

/** Live count for the red nav badge (#74). Disappears when it reaches 0. */
export async function fetchPendingCount(): Promise<number> {
  const { total } = await fetchPendingQueue();
  return total;
}
