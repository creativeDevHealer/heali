import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import { checkUploadFile, uploadProblemMessage } from "@/lib/storage/upload-validation";

// PRIVATE bucket — must exist in Supabase with "public: false". See migration
// notes accompanying the PR that introduced this. Client invoices contain
// patient treatment details, so we never want public URLs in storage.
const BUCKET = "client-documents";
const SUBPATH = "invoices";

export async function POST(request: Request) {
  // The caller renders `error` straight into the form, so it is user copy.
  // Resolved before the try so the catch below can reach it too.
  const t = await getTranslations("actionErrors");

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: t("notSignedIn") }, { status: 401 });

    const formData = await request.formData();
    const entry = formData.get("file");

    // PRD §12.1 — a PDF or a photo, up to 10 MB, checked from the file's own
    // bytes; the stored extension and content type come from that check,
    // never from the name the browser sent.
    const upload = await checkUploadFile(entry, "document");
    if (!upload.ok) {
      return NextResponse.json(
        { error: await uploadProblemMessage(upload.problem, "document") },
        { status: upload.problem === "tooLarge" ? 413 : 400 }
      );
    }

    const path = `${SUBPATH}/${user.id}/${Date.now()}.${upload.extension}`;

    const admin = createAdminClient();
    const { error: uploadError } = await admin.storage
      .from(BUCKET)
      .upload(path, upload.buffer, { contentType: upload.contentType });

    if (uploadError) {
      console.error("[upload-client-invoice] storage upload failed:", uploadError);
      return NextResponse.json({ error: uploadError.message }, { status: 500 });
    }

    // Return the storage PATH — not a public URL. The path is persisted to
    // practitioner_client_invoices.file_url. Display sites resolve it to a
    // short-lived signed URL via getSignedClientDocumentUrl.
    return NextResponse.json({ path, name: (entry as File).name.slice(0, 200) });
  } catch (err) {
    console.error("[upload-client-invoice] route threw:", err);
    return NextResponse.json({ error: t("fileUploadFailed") }, { status: 500 });
  }
}
