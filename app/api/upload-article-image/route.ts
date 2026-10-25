import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { getPractitionerCapability } from "@/lib/auth/practitioner-capability";
import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";

/**
 * The image on an article card and at the top of the article — PRD §11,
 * Figma §37.2 (admin create/edit modal) and the therapist's own editor.
 *
 * An API route rather than a server action because a server action body is
 * capped at 1 MB, which a phone photo easily passes. Returns the public URL;
 * the article form saves it with the rest of the article, so an image picked
 * and then abandoned never reaches a live article.
 */

const BUCKET = "article-images";
const MAX_BYTES = 5 * 1024 * 1024;
const TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export async function POST(request: Request) {
  // The caller shows `error` in a toast, so it is user copy.
  const t = await getTranslations("actionErrors");
  const tPlus = await getTranslations("contentPlus.articles");

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: t("notSignedIn") }, { status: 401 });

    // Only the two roles that write articles — and a patient who also joined
    // as a therapist, who keeps role 'patient' (client notes 2026-10-25).
    const { data: me } = await supabase.from("users").select("role").eq("id", user.id).single();
    const writesArticles =
      me?.role === "admin" ||
      me?.role === "practitioner" ||
      (me?.role === "patient" && !!(await getPractitionerCapability(supabase, user.id)));
    if (!writesArticles) {
      return NextResponse.json({ error: t("unauthorized") }, { status: 403 });
    }

    const rl = await checkRateLimit({
      bucket: "article-image",
      max: 30,
      windowSeconds: 3600,
      identifier: user.id,
    });
    if (!rl.success) {
      return NextResponse.json(
        { error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) },
        { status: 429 }
      );
    }

    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: t("noFileSelected") }, { status: 400 });
    }
    const ext = TYPES[file.type];
    if (!ext) return NextResponse.json({ error: tPlus("imageWrongType") }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: tPlus("imageTooLarge") }, { status: 400 });

    const admin = createAdminClient();
    // The bucket isn't in scripts/create-storage-buckets.mjs yet; create it on
    // first use (a no-op error once it exists), as the avatar upload does.
    await admin.storage
      .createBucket(BUCKET, { public: true, fileSizeLimit: MAX_BYTES })
      .catch(() => {});

    // A fresh name per upload: replacing an image changes its URL, so the old
    // bytes cached by the CDN and browsers are never served for the new one.
    const path = `articles/${user.id}/${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await admin.storage
      .from(BUCKET)
      .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type });
    if (uploadError) {
      console.error("[upload-article-image] upload failed:", uploadError);
      return NextResponse.json({ error: tPlus("imageUploadFailed") }, { status: 500 });
    }

    const {
      data: { publicUrl },
    } = admin.storage.from(BUCKET).getPublicUrl(path);
    return NextResponse.json({ url: publicUrl });
  } catch (err) {
    console.error("[upload-article-image] failed:", err);
    return NextResponse.json({ error: tPlus("imageUploadFailed") }, { status: 500 });
  }
}
