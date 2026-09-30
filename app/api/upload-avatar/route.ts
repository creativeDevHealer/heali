import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import { inngest } from "@/lib/inngest/client";
import { publishPractitionerIfReady } from "@/lib/practitioners/publication";
import { checkUploadFile, uploadProblemMessage } from "@/lib/storage/upload-validation";

export async function POST(request: Request) {
  // The caller renders `error` straight into the form, so it is user copy.
  // Resolved before the try so the catch below can reach it too.
  const t = await getTranslations("actionErrors");

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: t("notSignedIn") }, { status: 401 });
    }

    const formData = await request.formData();

    // PRD §12.1 — the avatars bucket is public, so what lands there is decided
    // here from the file's own bytes: a JPEG, PNG or WebP photo up to 5 MB,
    // stored under the extension and content type of what it really is.
    const upload = await checkUploadFile(formData.get("file"), "image");
    if (!upload.ok) {
      return NextResponse.json(
        { error: await uploadProblemMessage(upload.problem, "image") },
        { status: upload.problem === "tooLarge" ? 413 : 400 }
      );
    }

    const path = `${user.id}/avatar.${upload.extension}`;

    const admin = createAdminClient();
    const { error: uploadError } = await admin.storage
      .from("avatars")
      .upload(path, upload.buffer, { contentType: upload.contentType, upsert: true });

    if (uploadError) {
      console.error("Avatar upload error:", uploadError);
      return NextResponse.json({ error: uploadError.message }, { status: 500 });
    }

    const { data: { publicUrl } } = admin.storage.from("avatars").getPublicUrl(path);

    // Persist the URL to whichever profile rows the user has. Always
    // write to users (every role has a row there), then best-effort to
    // patient/practitioner profiles for users who have one.
    const { data: account } = await admin
      .from("users")
      .update({ profile_photo_url: publicUrl, updated_at: new Date().toISOString() })
      .eq("id", user.id)
      .select("role")
      .maybeSingle();
    // A patient is given a profile row if they have none yet — a Google
    // sign-up whose Google photo wasn't adopted has no row, and a plain
    // update would drop the photo they just chose. Other roles keep the
    // update-only write, so an admin never gains a patient profile.
    await (account?.role === "patient"
      ? admin
          .from("patient_profiles")
          .upsert(
            { user_id: user.id, profile_photo_url: publicUrl, updated_at: new Date().toISOString() },
            { onConflict: "user_id" }
          )
      : admin
          .from("patient_profiles")
          .update({ profile_photo_url: publicUrl, updated_at: new Date().toISOString() })
          .eq("user_id", user.id));
    const { data: practitionerProfile } = await admin
      .from("practitioner_profiles")
      .update({ profile_photo_url: publicUrl, updated_at: new Date().toISOString() })
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();

    // #55 — therapist photos go on one flat background so the discovery grid
    // reads as a single set. Handed to a background job: the cutout takes
    // seconds and the photo the therapist just picked is already live, so
    // there is nothing to wait for. Patients are left as uploaded.
    if (practitionerProfile) {
      try {
        await inngest.send({
          name: "practitioner/photo.uploaded",
          data: { userId: user.id, path },
        });
      } catch (err) {
        // A photo that keeps its own background is a cosmetic miss, not a
        // failed upload — never fail the request over it.
        console.error("[upload-avatar] inngest send failed:", err);
      }

      // #53 — an approved therapist held off the site only for want of a
      // photo goes live now. Never throws; the upload has already succeeded.
      await publishPractitionerIfReady(user.id);
    }

    return NextResponse.json({ url: publicUrl });
  } catch (err) {
    console.error("Avatar upload route error:", err);
    return NextResponse.json({ error: t("photoUploadFailed") }, { status: 500 });
  }
}
