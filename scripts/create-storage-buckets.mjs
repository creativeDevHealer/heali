// Creates the Supabase Storage buckets the app uploads to. Idempotent —
// existing buckets are left alone (their visibility is reported, not changed).
//
// Storage buckets are NOT part of the Drizzle schema, so `drizzle-kit push`
// does not create them. On a fresh Supabase project every upload fails with
// "Bucket not found" until this runs.
//
//   avatars          public  — profile photos, served via getPublicUrl()
//   certificates     public  — practitioner credentials, served via getPublicUrl()
//   client-documents PRIVATE — invoices/references containing patient treatment
//                              details; read only through short-lived signed
//                              URLs (lib/storage/signed-client-document-url.ts).
//                              Must never be public.
//   article-images   public  — article cover images (app/api/upload-article-image),
//                              served via getPublicUrl()
//   external-recommendations
//                    PRIVATE — therapists' screenshots of recommendations from
//                              elsewhere (client notes 2026-10-25). They show
//                              third parties' names/photos and are moderated,
//                              so pending/rejected ones must not be reachable;
//                              read only through short-lived signed URLs
//                              (lib/external-recommendations/server.ts).
import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "./_env.mjs";

const BUCKETS = [
  { id: "avatars", public: true, fileSizeLimit: 5 * 1024 * 1024 },
  { id: "certificates", public: true, fileSizeLimit: 10 * 1024 * 1024 },
  { id: "client-documents", public: false, fileSizeLimit: 10 * 1024 * 1024 },
  { id: "article-images", public: true, fileSizeLimit: 5 * 1024 * 1024 },
  { id: "external-recommendations", public: false, fileSizeLimit: 5 * 1024 * 1024 },
];

const admin = createClient(
  requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
  requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
  { auth: { persistSession: false } }
);

const { data: existing, error: listError } = await admin.storage.listBuckets();
if (listError) {
  console.error("Could not list buckets:", listError.message);
  process.exit(1);
}
const byId = new Map((existing ?? []).map((b) => [b.id, b]));

let failed = 0;
for (const bucket of BUCKETS) {
  const found = byId.get(bucket.id);

  if (found) {
    const visibility = found.public ? "public" : "private";
    const expected = bucket.public ? "public" : "private";
    if (visibility === expected) {
      console.log(`ok       ${bucket.id} (already exists, ${visibility})`);
    } else {
      // Don't silently flip visibility — on client-documents that would either
      // expose patient data or break every signed-URL read.
      console.warn(
        `MISMATCH ${bucket.id} is ${visibility}, expected ${expected} — ` +
          `left unchanged, fix it in the dashboard`
      );
      failed++;
    }
    continue;
  }

  const { error } = await admin.storage.createBucket(bucket.id, {
    public: bucket.public,
    fileSizeLimit: bucket.fileSizeLimit,
  });
  if (error) {
    console.error(`FAILED   ${bucket.id}: ${error.message}`);
    failed++;
  } else {
    console.log(
      `created  ${bucket.id} (${bucket.public ? "public" : "private"}, ` +
        `${bucket.fileSizeLimit / 1024 / 1024}MB limit)`
    );
  }
}

console.log(failed ? `\n${failed} bucket(s) need attention.` : "\nAll buckets ready.");
process.exit(failed ? 1 : 0);
