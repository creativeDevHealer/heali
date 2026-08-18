/**
 * Adds `automated_email_log` — the dedupe ledger behind the B2B automations
 * (notes #78–#93).
 *
 * Nearly every scheduled email in the B2B spec is "send once per X": once per
 * org, once per plan, once a month per employee. Without a record of what went
 * out, a daily cron re-sends the same nudge every morning. Each row is one
 * delivery, and the jobs check this table before sending.
 *
 * Deliberately not unique on (kind, ref_id): #93 repeats monthly, so the jobs
 * query the most recent row and compare dates instead.
 */
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

const statements = [
  `CREATE TABLE IF NOT EXISTS automated_email_log (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     kind text NOT NULL,
     ref_id uuid NOT NULL,
     sent_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS automated_email_log_lookup
     ON automated_email_log (kind, ref_id, sent_at DESC)`,
  `ALTER TABLE automated_email_log ENABLE ROW LEVEL SECURITY`,
  // Written only by the service role from Inngest jobs; no client ever reads it.
  `DROP POLICY IF EXISTS automated_email_log_admin ON automated_email_log`,
  `CREATE POLICY automated_email_log_admin ON automated_email_log
     FOR SELECT TO authenticated USING (public.is_admin())`,
];

try {
  await sql.begin(async (tx) => {
    for (const statement of statements) {
      await tx.unsafe(statement);
      console.log("ok:", statement.split("\n")[0].slice(0, 70));
    }
  });
  console.log("\nautomated_email_log ready.");
} catch (err) {
  console.error("failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
