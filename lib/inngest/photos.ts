import { inngest } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  isPhotoBackgroundNormalisationEnabled,
  normalisePhotoBackground,
} from "@/lib/images/background";

/**
 * Puts every therapist photo on the same flat background — therapist note #55.
 *
 * Runs in the background rather than inside the upload request for two
 * reasons: a cutout call takes seconds, and a therapist mid-onboarding should
 * not sit on a spinner for it. The photo they uploaded goes live immediately
 * and is quietly replaced by the processed version when this finishes.
 *
 * Triggered by emitting `practitioner/photo.uploaded` from the avatar upload
 * route. Inert — a logged skip, not an error — until REMOVE_BG_API_KEY is set.
 */
export const normalisePractitionerPhoto = inngest.createFunction(
  {
    id: "normalise-practitioner-photo",
    name: "Put a therapist photo on a uniform background",
    // A therapist re-uploading twice in quick succession should only produce
    // one processed result, and it should be the newer photo.
    concurrency: { key: "event.data.userId", limit: 1 },
  },
  { event: "practitioner/photo.uploaded" },
  async ({ event, step }) => {
    const userId = event.data.userId as string;
    const path = event.data.path as string;
    if (!userId || !path) return { skipped: "missing userId or path" };

    if (!isPhotoBackgroundNormalisationEnabled()) {
      return { skipped: "REMOVE_BG_API_KEY not configured" };
    }

    // Download, process and re-upload in one step: the image bytes are not
    // JSON, so they cannot be handed between steps anyway.
    return step.run("normalise", async () => {
      const admin = createAdminClient();

      const { data: original, error: downloadError } = await admin.storage
        .from("avatars")
        .download(path);
      if (downloadError || !original) {
        console.error("[photo-background] download failed:", downloadError);
        return { skipped: "original not found" };
      }

      const processed = await normalisePhotoBackground({
        buffer: Buffer.from(await original.arrayBuffer()),
        contentType: original.type || "image/jpeg",
      });
      // Null means the service declined or is down. The uploaded photo stays
      // exactly as it is — a therapist is never left without one.
      if (!processed) return { skipped: "photo left as uploaded" };

      // A separate path, not an overwrite: the public URL of the original is
      // already on a CDN and in browser caches, so writing over it would keep
      // serving the old bytes. A new path changes the URL, which is what makes
      // the swap visible.
      const uniformPath = `${userId}/avatar-uniform.jpg`;
      const { error: uploadError } = await admin.storage
        .from("avatars")
        .upload(uniformPath, processed.buffer, {
          contentType: processed.contentType,
          upsert: true,
        });
      if (uploadError) {
        console.error("[photo-background] upload failed:", uploadError);
        return { skipped: "upload failed" };
      }

      const {
        data: { publicUrl },
      } = admin.storage.from("avatars").getPublicUrl(uniformPath);
      // Re-uploading to the same path across attempts keeps the URL stable, so
      // a cache-busting stamp is what actually moves the image on.
      const versionedUrl = `${publicUrl}?v=${Date.now()}`;

      const updatedAt = new Date().toISOString();
      await admin
        .from("users")
        .update({ profile_photo_url: versionedUrl, updated_at: updatedAt })
        .eq("id", userId);
      await admin
        .from("practitioner_profiles")
        .update({ profile_photo_url: versionedUrl, updated_at: updatedAt })
        .eq("user_id", userId);

      return { url: versionedUrl };
    });
  }
);
