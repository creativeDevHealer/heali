import "server-only";

import type { Locale } from "@/i18n/request";

/**
 * Heali's own Google reviews for the homepage — QA 2026-09-28 §5: "replace with
 * real Google reviews, displayed so it is clear they are from Google".
 *
 * One Places API (New) Place Details call for Heali's Google Business profile
 * (GOOGLE_PLACE_ID), field-masked to the rating and reviews. Cached in Next's
 * data cache for a day per language, so the homepage costs one API call per
 * language per day however many people load it.
 *
 * The reviews are shown as Google returns them — the author's name, photo and
 * profile link, the rating, Google's own relative time, and a link to the
 * review on Google Maps — which is what Google's attribution rules for Places
 * content ask for. The text is the reviewer's original words (`originalText`),
 * not Google's machine translation.
 *
 * Null when unconfigured or when the call fails; the homepage then simply
 * doesn't show a Google block.
 */

const PLACES_BASE_URL = "https://places.googleapis.com/v1";
const REVALIDATE_SECONDS = 60 * 60 * 24;

export interface GoogleReview {
  /** Stable id from Google ("places/…/reviews/…"). */
  id: string;
  authorName: string;
  authorUri: string | null;
  authorPhotoUri: string | null;
  rating: number;
  /** Google's own localised "3 weeks ago". */
  relativeTime: string;
  text: string;
  /** BCP-47 of `text`, so it can be laid out in its own direction. */
  languageCode: string | null;
  /** The review itself on Google Maps. */
  reviewUri: string | null;
}

export interface GooglePlaceReviews {
  placeName: string;
  rating: number | null;
  totalRatings: number;
  /** The place's page on Google Maps — "all reviews". */
  placeUri: string | null;
  reviews: GoogleReview[];
}

export function isGoogleReviewsEnabled(): boolean {
  return Boolean(process.env.GOOGLE_MAPS_API_KEY && process.env.GOOGLE_PLACE_ID);
}

interface PlaceReviewPayload {
  name?: string;
  rating?: number;
  relativePublishTimeDescription?: string;
  text?: { text?: string; languageCode?: string };
  originalText?: { text?: string; languageCode?: string };
  authorAttribution?: { displayName?: string; uri?: string; photoUri?: string };
  googleMapsUri?: string;
}

export async function fetchGoogleReviews(locale: Locale): Promise<GooglePlaceReviews | null> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  const placeId = process.env.GOOGLE_PLACE_ID?.trim();
  if (!key || !placeId) return null;

  try {
    const params = new URLSearchParams({ languageCode: locale });
    const res = await fetch(`${PLACES_BASE_URL}/places/${encodeURIComponent(placeId)}?${params}`, {
      headers: {
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "displayName,rating,userRatingCount,googleMapsUri,reviews",
      },
      // No abort signal: a fetch with one isn't guaranteed to use the data
      // cache, and the cache is what keeps this to one call a day.
      next: { revalidate: REVALIDATE_SECONDS, tags: ["google-reviews"] },
    });
    if (!res.ok) {
      console.error("[google-reviews] details failed:", res.status, await res.text());
      return null;
    }

    const json = (await res.json()) as {
      displayName?: { text?: string };
      rating?: number;
      userRatingCount?: number;
      googleMapsUri?: string;
      reviews?: PlaceReviewPayload[];
    };

    const reviews: GoogleReview[] = (json.reviews ?? [])
      .map((r, index) => {
        const original = r.originalText?.text?.trim() ? r.originalText : r.text;
        return {
          id: r.name ?? `review-${index}`,
          authorName: r.authorAttribution?.displayName?.trim() ?? "",
          authorUri: r.authorAttribution?.uri ?? null,
          authorPhotoUri: r.authorAttribution?.photoUri ?? null,
          rating: typeof r.rating === "number" ? r.rating : 0,
          relativeTime: r.relativePublishTimeDescription ?? "",
          text: original?.text?.trim() ?? "",
          languageCode: original?.languageCode ?? null,
          reviewUri: r.googleMapsUri ?? null,
        };
      })
      // A star-only review has nothing to read on a testimonials strip.
      .filter((r) => r.text && r.authorName);

    return {
      placeName: json.displayName?.text ?? "Heali",
      rating: typeof json.rating === "number" ? json.rating : null,
      totalRatings: json.userRatingCount ?? 0,
      placeUri: json.googleMapsUri ?? null,
      reviews,
    };
  } catch (err) {
    console.error("[google-reviews] threw:", err);
    return null;
  }
}
