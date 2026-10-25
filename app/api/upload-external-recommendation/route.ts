import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import { checkUploadFile, uploadProblemMessage } from "@/lib/storage/upload-validation";
import { isMissingTableError } from "@/lib/supabase/schema-errors";
import { MAX_EXTERNAL_RECOMMENDATIONS } from "@/lib/external-recommendations/constants";
import {
  EXTERNAL_RECOMMENDATIONS_BUCKET,
  EXTERNAL_RECOMMENDATIONS_TABLE,
  toExternalRecommendations,
  type ExternalRecommendationRow,
} from "@/lib/external-recommendations/server";

/**
 * One screenshot of a recommendation the therapist received elsewhere —
 * client notes 2026-10-25. Stored in a PRIVATE bucket and saved as 'pending';
 * it reaches the public profile only after an admin approves it.
 *
 * Upload and row insert happen here together, so a file never sits in storage
 * without a row the therapist can see and delete.
 */
export async function POST(request: Request) {
  // The caller shows `error` in a toast, so it is user copy. Resolved before
  // the try so the catch below can reach it too.
  const t = await getTranslations("actionErrors");
  const tRec = await getTranslations("practitioner.externalRecommendations");

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: t("notSignedIn") }, { status: 401 });

    const admin = createAdminClient();
    const { data: profile } = await admin
      .from("practitioner_profiles")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!profile) return NextResponse.json({ error: t("profileNotFound") }, { status: 403 });

    // The cap counts every row, rejected ones too — deleting a rejected
    // screenshot frees its place. Checked before the file is read or stored.
    const { count, error: countError } = await admin
      .from(EXTERNAL_RECOMMENDATIONS_TABLE)
      .select("id", { count: "exact", head: true })
      .eq("practitioner_id", profile.id);
    if (countError) {
      // Before the migration has run the page hides the section; a stale tab
      // that still posts here gets a plain message instead of a 500.
      if (isMissingTableError(countError)) {
        return NextResponse.json({ error: tRec("unavailable") }, { status: 503 });
      }
      console.error("[upload-external-recommendation] count failed:", countError);
      return NextResponse.json({ error: t("fileUploadFailed") }, { status: 500 });
    }
    if ((count ?? 0) >= MAX_EXTERNAL_RECOMMENDATIONS) {
      return NextResponse.json(
        { error: tRec("limitReached", { max: MAX_EXTERNAL_RECOMMENDATIONS }) },
        { status: 409 }
      );
    }

    // PRD §12.1 — JPG, PNG or WebP up to 5 MB, checked from the file's own
    // bytes; the stored extension and content type come from that check.
    const upload = await checkUploadFile((await request.formData()).get("file"), "image");
    if (!upload.ok) {
      return NextResponse.json(
        { error: await uploadProblemMessage(upload.problem, "image") },
        { status: upload.problem === "tooLarge" ? 413 : 400 }
      );
    }

    // Owner's user id first, like the client-documents paths.
    const path = `${user.id}/${Date.now()}.${upload.extension}`;
    const { error: uploadError } = await admin.storage
      .from(EXTERNAL_RECOMMENDATIONS_BUCKET)
      .upload(path, upload.buffer, { contentType: upload.contentType });
    if (uploadError) {
      console.error("[upload-external-recommendation] storage upload failed:", uploadError);
      return NextResponse.json({ error: t("fileUploadFailed") }, { status: 500 });
    }

    const { data: row, error: insertError } = await admin
      .from(EXTERNAL_RECOMMENDATIONS_TABLE)
      .insert({ practitioner_id: profile.id, image_path: path, status: "pending" })
      .select("id, practitioner_id, image_path, status, created_at")
      .single();
    if (insertError || !row) {
      // Don't leave an orphan file behind.
      await admin.storage.from(EXTERNAL_RECOMMENDATIONS_BUCKET).remove([path]);
      // The database trigger enforces the cap too (two uploads racing).
      if (/external_recommendations_limit/i.test(insertError?.message ?? "")) {
        return NextResponse.json(
          { error: tRec("limitReached", { max: MAX_EXTERNAL_RECOMMENDATIONS }) },
          { status: 409 }
        );
      }
      console.error("[upload-external-recommendation] insert failed:", insertError);
      return NextResponse.json({ error: t("fileUploadFailed") }, { status: 500 });
    }

    const [item] = await toExternalRecommendations([row as ExternalRecommendationRow]);
    return NextResponse.json({ item });
  } catch (err) {
    console.error("[upload-external-recommendation] route threw:", err);
    return NextResponse.json({ error: t("fileUploadFailed") }, { status: 500 });
  }
}
