/**
 * Adds `users.locale` — the recipient's language for asynchronous messages.
 *
 * The UI resolves language from a cookie, which works for anything rendered in
 * a request. Email does not have one: an Inngest job sending a booking reminder
 * at 03:00, or a gift email addressed to someone with no account yet, has no
 * request to read. So the preference has to be stored against the person.
 *
 * Nullable on purpose. Null means "never chose", which is Hebrew — the same
 * default the cookie-less UI uses — and lets us tell an explicit Hebrew choice
 * apart from no choice at all if that ever matters.
 */
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

const statements = [
  `ALTER TABLE public.users ADD COLUMN IF NOT EXISTS locale text`,
  `ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_locale_supported`,
  `ALTER TABLE public.users ADD CONSTRAINT users_locale_supported
     CHECK (locale IS NULL OR locale IN ('he','en'))`,
];

try {
  await sql.begin(async (tx) => {
    for (const statement of statements) {
      await tx.unsafe(statement);
      console.log("ok:", statement.split("\n")[0].slice(0, 72));
    }
  });

  const [{ count }] = await sql`SELECT count(*)::int AS count FROM public.users WHERE locale IS NOT NULL`;
  console.log(`\nusers.locale ready. ${count} row(s) currently carry an explicit preference.`);
} catch (err) {
  console.error("failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
