/**
 * Uniform background for therapist photos — therapist note #55.
 *
 * The note asks for an automatic mechanism that detects the background of an
 * uploaded photo, removes it, and replaces it with one flat colour so every
 * therapist card and profile reads as one consistent set rather than a
 * scrapbook of living rooms and car interiors.
 *
 * Segmentation is the whole job, and it is not something to hand-roll: a
 * threshold-on-corner-pixels approach eats hair and light clothing, which is
 * worse than leaving the photo alone. So this calls a cutout service and asks
 * it to composite onto the flat colour in the same request — meaning no image
 * library is needed in the app at all, and the response is a finished photo.
 *
 * Guarded by `isPhotoBackgroundNormalisationEnabled()`, the same shape as the
 * CardCom and Places integrations: with no key configured the uploaded photo is
 * stored exactly as it is today and nothing in the product changes. That keeps
 * the credential a launch task rather than a blocker.
 */

const REMOVE_BG_URL = "https://api.remove.bg/v1.0/removebg";

/** Flat colour behind every therapist, as a hex string with no leading "#". */
export const PROFILE_PHOTO_BG_COLOR = (
  process.env.PROFILE_PHOTO_BG_COLOR ?? "FFFFFF"
).replace(/^#/, "");

export function isPhotoBackgroundNormalisationEnabled(): boolean {
  return Boolean(process.env.REMOVE_BG_API_KEY);
}

export interface NormalisedPhoto {
  buffer: Buffer;
  contentType: string;
}

/**
 * Cut the subject out and place them on the flat colour.
 *
 * Returns null — never throws — when the service is not configured, rejects
 * the image, or fails for any other reason. Every caller treats that as "keep
 * the original", because a therapist whose photo could not be processed must
 * still end up with a photo.
 */
export async function normalisePhotoBackground(
  input: NormalisedPhoto,
  options: { backgroundColor?: string } = {}
): Promise<NormalisedPhoto | null> {
  const apiKey = process.env.REMOVE_BG_API_KEY;
  if (!apiKey) return null;

  try {
    const form = new FormData();
    form.append("image_file", new Blob([new Uint8Array(input.buffer)], { type: input.contentType }));
    // The subject is a person, which lets the service pick the portrait model.
    form.append("type", "person");
    form.append("size", "auto");
    // Compositing happens service-side, so what comes back is already the
    // finished photo — no alpha channel left for us to flatten.
    form.append("bg_color", options.backgroundColor ?? PROFILE_PHOTO_BG_COLOR);
    // JPEG, because a solid background gains nothing from PNG and the file is
    // served on every card in the discovery grid.
    form.append("format", "jpg");

    const response = await fetch(REMOVE_BG_URL, {
      method: "POST",
      headers: { "X-Api-Key": apiKey },
      body: form,
    });

    if (!response.ok) {
      // 402 = out of credits, 400 = unusable image (no person found, too
      // small). Both mean "keep the original", so they are logged rather than
      // raised.
      console.error(
        "[photo-background] remove.bg rejected the image:",
        response.status,
        await response.text()
      );
      return null;
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength === 0) return null;

    return { buffer, contentType: "image/jpeg" };
  } catch (err) {
    console.error("[photo-background] request threw:", err);
    return null;
  }
}
