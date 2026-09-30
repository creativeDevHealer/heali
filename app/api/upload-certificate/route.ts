import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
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
    const entry = formData.get("file");

    // PRD §12.1 — the certificates bucket is public: only a PDF or a photo of
    // the certificate, up to 10 MB, checked from the file's own bytes. The
    // stored extension and content type come from that check, never from the
    // name the browser sent.
    const upload = await checkUploadFile(entry, "document");
    if (!upload.ok) {
      return NextResponse.json(
        { error: await uploadProblemMessage(upload.problem, "document") },
        { status: upload.problem === "tooLarge" ? 413 : 400 }
      );
    }
    // Kept for display only (the admin sees what the therapist called it).
    const fileName = (entry as File).name.slice(0, 200);

    const ext = upload.extension;
    const path = `${user.id}/${Date.now()}.${ext}`;

    const admin = createAdminClient();
    const { error: uploadError } = await admin.storage
      .from("certificates")
      .upload(path, upload.buffer, { contentType: upload.contentType });

    if (uploadError) {
      console.error("Certificate upload error:", uploadError);
      return NextResponse.json({ error: uploadError.message }, { status: 500 });
    }

    const { data: { publicUrl } } = admin.storage.from("certificates").getPublicUrl(path);

    // Persist metadata so the document survives session abandonment and reloads
    // on onboarding resume. Best-effort — UI still functions if insert fails.
    const { data: profile } = await admin
      .from("practitioner_profiles")
      .select("id")
      .eq("user_id", user.id)
      .single();

    if (profile) {
      await admin.from("practitioner_documents").insert({
        practitioner_id: profile.id,
        file_url: publicUrl,
        file_name: fileName,
        file_type: ext,
      });
    }

    return NextResponse.json({ url: publicUrl, name: fileName });
  } catch (err) {
    console.error("Upload route error:", err);
    return NextResponse.json({ error: t("fileUploadFailed") }, { status: 500 });
  }
}
