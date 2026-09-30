"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { logAdminAction } from "@/lib/admin/audit";
import { getTranslations } from "next-intl/server";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface PendingReview {
  id: string;
  rating: number;
  comment: string;
  isAnonymous: boolean;
  reviewerFirstName: string;
  status: "submitted" | "approved" | "rejected" | "removed";
  createdAt: string;
  bookingId: string;
  practitionerId: string;
  practitionerName: string;
}

// Two-step fetch (reviews → bookings → practitioner_profiles → users) instead
// of a triple-nested PostgREST join — clearer, doesn't depend on FK constraint
// names matching Drizzle's auto-generated form.
export async function fetchPendingReviews(
  statusFilter: PendingReview["status"] = "submitted"
): Promise<PendingReview[]> {
  await requireAdmin();
  const supabase = await createClient();

  const { data: reviews } = await supabase
    .from("reviews")
    .select("id, rating, comment, is_anonymous, reviewer_first_name, status, created_at, booking_id")
    .eq("status", statusFilter)
    .order("created_at", { ascending: false })
    .limit(100);

  if (!reviews || reviews.length === 0) return [];

  const bookingIds = reviews.map((r: { booking_id: string }) => r.booking_id);
  const { data: bookings } = await supabase
    .from("bookings")
    .select("id, practitioner_id")
    .in("id", bookingIds);

  const bookingToPrac: Record<string, string> = {};
  (bookings ?? []).forEach((b: { id: string; practitioner_id: string }) => {
    bookingToPrac[b.id] = b.practitioner_id;
  });

  const practitionerIds = [...new Set(Object.values(bookingToPrac))];
  let pracNameMap: Record<string, string> = {};
  if (practitionerIds.length > 0) {
    const { data: profiles } = await supabase
      .from("practitioner_profiles")
      .select("id, user_id")
      .in("id", practitionerIds);

    const userIds = (profiles ?? []).map((p: { user_id: string }) => p.user_id);
    let userMap: Record<string, string> = {};
    if (userIds.length > 0) {
      const { data: users } = await supabase
        .from("users")
        .select("id, full_name")
        .in("id", userIds);
      userMap = (users ?? []).reduce(
        (acc: Record<string, string>, u: { id: string; full_name: string }) => {
          acc[u.id] = u.full_name;
          return acc;
        },
        {}
      );
    }
    pracNameMap = (profiles ?? []).reduce(
      (acc: Record<string, string>, p: { id: string; user_id: string }) => {
        acc[p.id] = userMap[p.user_id] ?? "";
        return acc;
      },
      {}
    );
  }

  return reviews.map((r: Record<string, unknown>) => {
    const bookingId = r.booking_id as string;
    const practitionerId = bookingToPrac[bookingId] ?? "";
    return {
      id: r.id as string,
      rating: r.rating as number,
      comment: (r.comment as string) ?? "",
      isAnonymous: r.is_anonymous as boolean,
      reviewerFirstName: (r.reviewer_first_name as string) ?? "",
      status: r.status as PendingReview["status"],
      createdAt: r.created_at as string,
      bookingId,
      practitionerId,
      practitionerName: pracNameMap[practitionerId] ?? "",
    };
  });
}

// Recompute the practitioner's average_rating and total_reviews from the
// CURRENT set of approved reviews tied to their bookings. Called after every
// moderation action — first-time approval, re-approval after rejection or
// removal, demotion of a previously-approved review, and edits.
//
// Service role: this writes the therapist's profile row, and the aggregate has
// to count every approved review whoever is asking.
async function recalcPractitionerRating(practitionerId: string): Promise<void> {
  const supabase = createAdminClient();

  const { data: bookings } = await supabase
    .from("bookings")
    .select("id")
    .eq("practitioner_id", practitionerId);

  let avg = 0;
  let count = 0;

  if (bookings && bookings.length > 0) {
    const bookingIds = bookings.map((b: { id: string }) => b.id);
    const { data: reviews } = await supabase
      .from("reviews")
      .select("rating")
      .in("booking_id", bookingIds)
      .eq("status", "approved");

    count = reviews?.length ?? 0;
    if (count > 0) {
      const sum = (reviews ?? []).reduce(
        (s: number, r: { rating: number }) => s + r.rating,
        0
      );
      avg = sum / count;
    }
  }

  const { error } = await supabase
    .from("practitioner_profiles")
    .update({
      average_rating: Number(avg.toFixed(2)),
      total_reviews: count,
      updated_at: new Date().toISOString(),
    })
    .eq("id", practitionerId);
  if (error) console.error("[recalcPractitionerRating] update failed:", error, { practitionerId });
}

/** The review and the therapist it's about, or null when it doesn't exist. */
async function loadReview(reviewId: string) {
  const admin = createAdminClient();
  const { data: review } = await admin
    .from("reviews")
    .select("id, booking_id, status, rating, comment")
    .eq("id", reviewId)
    .maybeSingle();
  if (!review) return null;
  const { data: booking } = await admin
    .from("bookings")
    .select("practitioner_id")
    .eq("id", review.booking_id)
    .maybeSingle();
  return { review, practitionerId: (booking?.practitioner_id as string | undefined) ?? null };
}

/**
 * Move a review to a moderation status, recount the therapist's rating and log
 * who did it. PRD §8.5 — only approved reviews are shown or counted.
 */
async function setReviewStatus(
  reviewId: string,
  status: "approved" | "rejected" | "removed",
  failedMessage: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const adminUser = await requireAdmin();

  const loaded = await loadReview(reviewId);
  if (!loaded) return { success: false, error: t("reviewNotFound") };

  const { error } = await createAdminClient()
    .from("reviews")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", reviewId);
  if (error) {
    console.error("[setReviewStatus] update failed:", error, { reviewId, status });
    return { success: false, error: failedMessage };
  }

  if (loaded.practitionerId) await recalcPractitionerRating(loaded.practitionerId);
  await logAdminAction({
    adminId: adminUser.id,
    entityType: "review",
    entityId: reviewId,
    action: status === "approved" ? "approve" : status === "rejected" ? "reject" : "remove",
    details: { from: loaded.review.status as string, practitionerId: loaded.practitionerId },
  });
  return { success: true };
}

export async function approveReview(reviewId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  return setReviewStatus(reviewId, "approved", t("reviewApproveFailed"));
}

/** A submitted review that won't be published. */
export async function rejectReview(reviewId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  return setReviewStatus(reviewId, "rejected", t("reviewRejectFailed"));
}

/**
 * PRD §8.5 — "admin can remove reviews". Taking down a review that was
 * published is 'removed', kept apart from 'rejected' (never published) so the
 * record says what happened. It can be restored from the Removed tab.
 */
export async function removeReview(reviewId: string): Promise<ActionResult> {
  const tPlus = await getTranslations("contentPlus.reviews");
  return setReviewStatus(reviewId, "removed", tPlus("removeFailed"));
}

/** Longest comment an admin can save — well above what the survey form allows. */
const MAX_COMMENT_LENGTH = 2000;

/**
 * PRD §8.5 — "admin can edit reviews". The written comment only: an admin can
 * take out a phone number or an insult, or clear the text entirely, but the
 * stars are the patient's own score of the session and are never rewritten by
 * the platform — a review whose score is illegitimate is removed instead. The
 * text before the edit is kept in the admin audit log.
 */
export async function updateReviewComment(reviewId: string, comment: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const tPlus = await getTranslations("contentPlus.reviews");
  const adminUser = await requireAdmin();

  const text = comment.trim();
  if (text.length > MAX_COMMENT_LENGTH) {
    return { success: false, error: tPlus("commentTooLong", { max: MAX_COMMENT_LENGTH }) };
  }

  const loaded = await loadReview(reviewId);
  if (!loaded) return { success: false, error: t("reviewNotFound") };
  const previous = (loaded.review.comment as string | null) ?? "";
  if (previous === text) return { success: true };

  const { error } = await createAdminClient()
    .from("reviews")
    .update({ comment: text || null, updated_at: new Date().toISOString() })
    .eq("id", reviewId);
  if (error) {
    console.error("[updateReviewComment] update failed:", error, { reviewId });
    return { success: false, error: tPlus("updateFailed") };
  }

  // Nothing in the average moves with the text, but every change recounts so
  // the stored aggregate can never lag behind the reviews it's built from.
  if (loaded.practitionerId) await recalcPractitionerRating(loaded.practitionerId);
  await logAdminAction({
    adminId: adminUser.id,
    entityType: "review",
    entityId: reviewId,
    action: "edit_comment",
    details: { previousComment: previous || null, comment: text || null },
  });
  return { success: true };
}

export async function fetchPendingReviewsCount(): Promise<number> {
  await requireAdmin();
  const supabase = await createClient();
  const { count } = await supabase
    .from("reviews")
    .select("id", { count: "exact", head: true })
    .eq("status", "submitted");
  return count ?? 0;
}

// ── Site testimonials — client notes 2026-09-28 §3 ──────────────────────────
// Asked for at the end of the post-treatment survey, published on the
// homepage only once approved here. A separate table from `reviews`: these are
// about Heali, not about a therapist, so they never touch a rating average.

export type TestimonialStatus = "pending" | "approved" | "rejected";

export interface AdminTestimonial {
  id: string;
  displayName: string;
  body: string;
  locale: string;
  status: TestimonialStatus;
  createdAt: string;
  consentedAt: string;
  /** The account behind it, for the admin's context only — never published. */
  patientName: string;
}

export async function fetchTestimonials(status: TestimonialStatus = "pending"): Promise<AdminTestimonial[]> {
  await requireAdmin();
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("site_testimonials")
    .select("id, user_id, display_name, body, locale, status, created_at, consented_at")
    .eq("status", status)
    .order("created_at", { ascending: false })
    .limit(100);
  // Surfaced as the page's load error (e.g. the migration hasn't run yet).
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) return [];

  const userIds = [...new Set(data.map((r: { user_id: string }) => r.user_id))];
  const { data: users } = await admin.from("users").select("id, full_name").in("id", userIds);
  const names = new Map((users ?? []).map((u: { id: string; full_name: string | null }) => [u.id, u.full_name ?? ""]));

  return data.map((r: Record<string, unknown>) => ({
    id: r.id as string,
    displayName: r.display_name as string,
    body: r.body as string,
    locale: (r.locale as string) ?? "he",
    status: r.status as TestimonialStatus,
    createdAt: r.created_at as string,
    consentedAt: r.consented_at as string,
    patientName: names.get(r.user_id as string) ?? "",
  }));
}

export async function setTestimonialStatus(
  id: string,
  status: Exclude<TestimonialStatus, "pending">
): Promise<ActionResult> {
  const user = await requireAdmin();
  const tPlus = await getTranslations("sitePlus.adminTestimonials");
  if (status !== "approved" && status !== "rejected") {
    return { success: false, error: tPlus("updateFailed") };
  }

  const now = new Date().toISOString();
  const { data, error } = await createAdminClient()
    .from("site_testimonials")
    .update({ status, reviewed_by: user.id, reviewed_at: now, updated_at: now })
    .eq("id", id)
    .select("id");
  if (error || !data || data.length === 0) {
    if (error) console.error("[setTestimonialStatus] failed:", error);
    return { success: false, error: tPlus("updateFailed") };
  }
  return { success: true };
}
