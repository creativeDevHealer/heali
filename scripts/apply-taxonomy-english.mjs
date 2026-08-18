/**
 * Adds English names to the treatment taxonomy — the follow-up the client asked
 * for after seeing "Booking confirmed — עיסוי רקמות עמוק with Dana".
 *
 * Treatment type and speciality names are DATA, not UI copy: they live in the
 * database, admin and therapists create new ones, and they are interpolated
 * into pages, emails and calendar entries. next-intl cannot help, because a row
 * added next week has no message key. So the translation lives beside the row.
 *
 * Nullable on purpose. Null means "no English name yet", and every read falls
 * back to the Hebrew one — so an untranslated row degrades to today's behaviour
 * instead of rendering blank.
 */
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

const statements = [
  `ALTER TABLE treatment_domains ADD COLUMN IF NOT EXISTS name_en text`,
  `ALTER TABLE specialties ADD COLUMN IF NOT EXISTS name_en text`,
  // Package names reach the patient the same way, through the gift email and
  // the packages page.
  `ALTER TABLE treatment_packages ADD COLUMN IF NOT EXISTS name_en text`,
  `ALTER TABLE treatment_packages ADD COLUMN IF NOT EXISTS description_en text`,
];

/**
 * Seed English for the taxonomy that ships with the product. Anything an admin
 * or therapist added later is left for them to fill in, which is why this is an
 * UPDATE keyed on the Hebrew name rather than a blanket backfill.
 */
const SEED = {
  "דיקור סיני": "Acupuncture",
  "עיסוי טיפולי": "Therapeutic massage",
  "רפלקסולוגיה": "Reflexology",
  "שיאצו": "Shiatsu",
  "מדיטציה": "Meditation",
  "יוגה": "Yoga",
  "היפנוזה טיפולית": "Clinical hypnotherapy",
  "פסיכולוגיה": "Psychology",
  "צמחי מרפא": "Herbal medicine",
  "טיפול בצמחי מרפא": "Herbal medicine",
  "נטורופתיה": "Naturopathy",
  "פיזיותרפיה": "Physiotherapy",
  "כירופרקטיקה": "Chiropractic",
  "אוסטאופתיה": "Osteopathy",
  "רייקי": "Reiki",
  "מיינדפולנס": "Mindfulness",
  "פסיכותרפיה": "Psychotherapy",
  "תזונה": "Nutrition",
  "אימון אישי": "Personal coaching",
  "טיפול זוגי": "Couples therapy",
};

try {
  await sql.begin(async (tx) => {
    for (const statement of statements) {
      await tx.unsafe(statement);
      console.log("ok:", statement.slice(0, 72));
    }

    let seeded = 0;
    for (const [he, en] of Object.entries(SEED)) {
      for (const table of ["treatment_domains", "specialties"]) {
        const rows = await tx.unsafe(
          `UPDATE ${table} SET name_en = $1 WHERE name = $2 AND name_en IS NULL RETURNING id`,
          [en, he]
        );
        seeded += rows.length;
      }
    }
    console.log(`\nseeded English for ${seeded} taxonomy row(s)`);
  });

  const [domains] = await sql`
    SELECT count(*)::int AS total, count(name_en)::int AS translated FROM treatment_domains`;
  const [specialties] = await sql`
    SELECT count(*)::int AS total, count(name_en)::int AS translated FROM specialties`;
  console.log(
    `treatment_domains: ${domains.translated}/${domains.total} translated\n` +
      `specialties:       ${specialties.translated}/${specialties.total} translated\n` +
      `(the rest fall back to Hebrew until an admin fills them in)`
  );
} catch (err) {
  console.error("failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
