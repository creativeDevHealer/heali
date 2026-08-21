import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import { inngest } from "@/lib/inngest/client";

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
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: t("noFileSelected") }, { status: 400 });
    }

    const ext = file.name.split(".").pop() ?? "jpg";
    const path = `${user.id}/avatar.${ext}`;
    const buffer = Buffer.from(await file.arrayBuffer());

    const admin = createAdminClient();
    const { error: uploadError } = await admin.storage
      .from("avatars")
      .upload(path, buffer, { contentType: file.type, upsert: true });

    if (uploadError) {
      console.error("Avatar upload error:", uploadError);
      return NextResponse.json({ error: uploadError.message }, { status: 500 });
    }

    const { data: { publicUrl } } = admin.storage.from("avatars").getPublicUrl(path);

    // Persist the URL to whichever profile rows the user has. Always
    // write to users (every role has a row there), then best-effort to
    // patient/practitioner profiles for users who have one.
    await admin
      .from("users")
      .update({ profile_photo_url: publicUrl, updated_at: new Date().toISOString() })
      .eq("id", user.id);
    await admin
      .from("patient_profiles")
      .update({ profile_photo_url: publicUrl, updated_at: new Date().toISOString() })
      .eq("user_id", user.id);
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
    }

    return NextResponse.json({ url: publicUrl });
  } catch (err) {
    console.error("Avatar upload route error:", err);
    return NextResponse.json({ error: t("photoUploadFailed") }, { status: 500 });
  }
}
