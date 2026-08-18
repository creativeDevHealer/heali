/**
 * Fills in the English names the first seed pass didn't cover.
 *
 * `apply-taxonomy-english.mjs` added the columns and seeded the taxonomy Heali
 * ships with under its canonical Hebrew names. This covers what was actually in
 * the database afterwards — the compound speciality names ("עיסוי רקמות עמוקות")
 * and the packages, which need a description as well as a name.
 *
 * Keyed on the Hebrew name and guarded by `name_en IS NULL`, so it never
 * overwrites something an admin has since typed, and re-running is a no-op.
 */
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

/** Applies to both treatment_domains and specialties — the names don't collide. */
const TAXONOMY = {
  // Treatment types
  "ארומתרפיה": "Aromatherapy",
  "הומאופתיה": "Homeopathy",
  "יוגה טיפולית": "Therapeutic yoga",
  "עיסוי רפואי": "Medical massage",
  "ריפוי בעיסוק": "Occupational therapy",
  // Specialities
  "חרדות ודיכאון": "Anxiety and depression",
  "טראומה": "Trauma",
  "כאבי גב": "Back pain",
  "מיגרנות": "Migraines",
  "ניקוי רעלים": "Detox",
  "עיסוי ספורט": "Sports massage",
  "עיסוי רקמות עמוקות": "Deep tissue massage",
  "עיסוי שוודי": "Swedish massage",
  "פוריות": "Fertility",
  "קונדליני יוגה": "Kundalini yoga",
  "רפלקסולוגיה לילדים": "Reflexology for children",
  "רפלקסולוגיה לנשים בהריון": "Prenatal reflexology",
  "תזונה קלינית": "Clinical nutrition",
};

const PACKAGES = {
  "חבילת היכרות": {
    name: "Starter package",
    description: "3 treatments at a special price — perfect for getting started",
  },
  "חבילת ריפוי": {
    name: "Healing package",
    description: "6 treatments for a deeper, continuous healing process",
  },
  "חבילת פרימיום": {
    name: "Premium package",
    description: "10 treatments — the best value, with personal guidance",
  },
  "חבילה זוגית": {
    name: "Couples package",
    description: "4 treatments for couples — a shared healing experience",
  },
};

try {
  await sql.begin(async (tx) => {
    let taxonomy = 0;
    for (const [he, en] of Object.entries(TAXONOMY)) {
      for (const table of ["treatment_domains", "specialties"]) {
        const rows = await tx.unsafe(
          `UPDATE ${table} SET name_en = $1 WHERE name = $2 AND name_en IS NULL RETURNING id`,
          [en, he]
        );
        taxonomy += rows.length;
      }
    }

    let packages = 0;
    for (const [he, en] of Object.entries(PACKAGES)) {
      const rows = await tx.unsafe(
        `UPDATE treatment_packages
            SET name_en = $1,
                description_en = COALESCE(description_en, $2)
          WHERE name = $3 AND name_en IS NULL
          RETURNING id`,
        [en.name, en.description, he]
      );
      packages += rows.length;
    }

    console.log(`seeded ${taxonomy} taxonomy row(s), ${packages} package(s)`);
  });

  for (const table of ["treatment_domains", "specialties", "treatment_packages"]) {
    const [row] = await sql.unsafe(
      `SELECT count(*)::int AS total, count(name_en)::int AS translated FROM ${table}`
    );
    console.log(`${table.padEnd(20)} ${row.translated}/${row.total} translated`);
  }
} catch (err) {
  console.error("failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
