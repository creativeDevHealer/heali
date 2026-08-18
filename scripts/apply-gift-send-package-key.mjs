/**
 * Records WHICH gift package a B2B send was for, not just its label.
 *
 * `org_gift_sends` stored only `package_label` — the Hebrew text as it read at
 * send time. That is the right thing to keep as a record, but it left the
 * scheduled dispatcher unable to name the package in any other language: it
 * runs days later, with only that text to go on, and so mailed a Hebrew package
 * name inside an otherwise English gift email.
 *
 * The key is stable and small ("all", "birth", "reserve", "couples"), which is
 * what the admin-editable settings in `lib/settings/b2b.ts` are keyed on, so a
 * later rename of the label still resolves.
 */
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

/** The labels Heali shipped with, so existing rows can be back-filled. */
const LABEL_TO_KEY = {
  "כל הטיפולים": "all",
  "חבילת לידה": "birth",
  "חבילת מילואים": "reserve",
  "חבילת זוגיות": "couples",
};

try {
  await sql.unsafe(`ALTER TABLE org_gift_sends ADD COLUMN IF NOT EXISTS package_key text`);
  console.log("ok: package_key column");

  let filled = 0;
  for (const [label, key] of Object.entries(LABEL_TO_KEY)) {
    const rows = await sql.unsafe(
      `UPDATE org_gift_sends SET package_key = $1
        WHERE package_label = $2 AND package_key IS NULL RETURNING id`,
      [key, label]
    );
    filled += rows.length;
  }

  const [remaining] = await sql`
    SELECT count(*)::int AS n FROM org_gift_sends WHERE package_key IS NULL`;
  console.log(
    `back-filled ${filled} send(s); ${remaining.n} left without a key ` +
      `(those keep showing their stored label, which is the old behaviour)`
  );
} catch (err) {
  console.error("failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
