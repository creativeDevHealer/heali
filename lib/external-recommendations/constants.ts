/**
 * Screenshots of recommendations a therapist received elsewhere (Google,
 * Facebook, WhatsApp…) — client notes 2026-10-25: a new therapist's "My
 * reviews" is empty, so they may upload up to ten of these to start out with
 * social proof. Each waits for admin approval; approved ones are shown on the
 * public profile apart from Heali's own reviews and never count towards the
 * rating.
 *
 * Shared by the client and the server; the storage side is in ./server.ts.
 */

export const MAX_EXTERNAL_RECOMMENDATIONS = 10;

/** Same cap and types as UploadKind "image" in lib/storage/upload-validation.ts. */
export const EXTERNAL_RECOMMENDATION_MAX_BYTES = 5 * 1024 * 1024;
export const EXTERNAL_RECOMMENDATION_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export type ExternalRecommendationStatus = "pending" | "approved" | "rejected";

export interface ExternalRecommendation {
  id: string;
  status: ExternalRecommendationStatus;
  /** A short-lived signed URL — the bucket is private. Empty if signing failed. */
  url: string;
  createdAt: string;
}
