"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export interface TherapistReview {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
}

export interface TherapistReviewsData {
  reviews: TherapistReview[];
  averageRating: number;
  totalReviews: number;
}

/**
 * Reviews of the signed-in therapist — therapist notes #32.
 *
 * Two rules from the note shape this:
 *   - only admin-APPROVED reviews are visible to the therapist, so a review
 *     that's still awaiting moderation (or was rejected) never shows here
 *   - the author is anonymous: no name or identifier is returned at all, not
 *     even when the patient left `is_anonymous` false. `reviewer_first_name`
 *     is deliberately not selected so it can't leak through the response.
 */
export async function fetchMyReviews(): Promise<TherapistReviewsData> {
  const empty = { reviews: [], averageRating: 0, totalReviews: 0 };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return empty;

  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();
  if (!profile) return empty;

  // reviews link to bookings, which carry the practitioner id.
  const { data: bookings } = await admin
    .from("bookings")
    .select("id")
    .eq("practitioner_id", profile.id);

  const bookingIds = (bookings ?? []).map((b: { id: string }) => b.id);
  if (bookingIds.length === 0) return empty;

  const { data } = await admin
    .from("reviews")
    .select("id, rating, comment, created_at")
    .in("booking_id", bookingIds)
    .eq("status", "approved")
    .order("created_at", { ascending: false });

  const reviews: TherapistReview[] = (data ?? []).map(
    (r: { id: string; rating: number; comment: string | null; created_at: string }) => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      createdAt: r.created_at,
    })
  );

  const totalReviews = reviews.length;
  const averageRating =
    totalReviews === 0
      ? 0
      : Number(
          (reviews.reduce((sum, r) => sum + r.rating, 0) / totalReviews).toFixed(1)
        );

  return { reviews, averageRating, totalReviews };
}
