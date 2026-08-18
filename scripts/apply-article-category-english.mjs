/**
 * English names for article categories.
 *
 * The same reasoning as the treatment taxonomy: a category is a database row an
 * admin manages, so next-intl cannot hold its label — a category added next
 * week would have no message key. The translation lives beside the row and is
 * nullable, so an untranslated category still renders its Hebrew name.
 */
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

const SEED = {
  "בריאות נשים": "Women's health",
  "גוף ונפש": "Body and mind",
  "טיפול טבעי": "Natural therapy",
  "ספורט ושיקום": "Sport and rehabilitation",
  "רפואה סינית": "Chinese medicine",
};

try {
  await sql.begin(async (tx) => {
    await tx.unsafe(`ALTER TABLE categories ADD COLUMN IF NOT EXISTS name_en text`);
    console.log("ok: categories.name_en");

    let seeded = 0;
    for (const [he, en] of Object.entries(SEED)) {
      const rows = await tx.unsafe(
        `UPDATE categories SET name_en = $1 WHERE name = $2 AND name_en IS NULL RETURNING id`,
        [en, he]
      );
      seeded += rows.length;
    }
    console.log(`seeded English for ${seeded} categor(y|ies)`);
  });

  const [row] = await sql`
    SELECT count(*)::int AS total, count(name_en)::int AS translated FROM categories`;
  console.log(
    `categories: ${row.translated}/${row.total} translated ` +
      `(the rest fall back to Hebrew until an admin fills them in)`
  );
} catch (err) {
  console.error("failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
