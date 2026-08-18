/**
 * Applies a migration file and records it in a ledger.
 *
 * Every schema change here has so far been pushed by its own one-off script,
 * which means nothing records what ran. This runs the .sql file itself — the
 * one committed to the repo — inside a transaction, and writes a row to
 * `schema_migrations` so the next person can see what is already applied.
 *
 * The migrations in this repo are written to be idempotent (ADD COLUMN IF NOT
 * EXISTS, DROP POLICY IF EXISTS then CREATE, guarded DO blocks), so re-running
 * one is safe — but the ledger means you don't have to rely on that.
 *
 *   node scripts/run-migration.mjs db/migrations/2026-08-english-names.sql
 *   node scripts/run-migration.mjs <file> --force   # re-run one already recorded
 *   node scripts/run-migration.mjs <file> --record-only  # already applied by hand
 *   node scripts/run-migration.mjs --list           # show what has been recorded
 *
 * Not every file here should be run: 2026-05-practitioner-bank-details.sql is
 * superseded by the RLS work and says so at the top. Read a migration before
 * pushing it.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const args = process.argv.slice(2);
const force = args.includes("--force");
const recordOnly = args.includes("--record-only");
const listOnly = args.includes("--list");
const file = args.find((a) => !a.startsWith("--"));

if (!file && !listOnly) {
  console.error("usage: node scripts/run-migration.mjs <path-to.sql> [--force]");
  console.error("       node scripts/run-migration.mjs --list");
  process.exit(1);
}

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

try {
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      name        text PRIMARY KEY,
      checksum    text NOT NULL,
      applied_at  timestamptz NOT NULL DEFAULT now()
    )`);

  if (listOnly) {
    const rows = await sql`SELECT name, applied_at FROM public.schema_migrations ORDER BY name`;
    if (rows.length === 0) console.log("no migrations recorded yet");
    for (const row of rows) {
      console.log(`  ${row.applied_at.toISOString().slice(0, 10)}  ${row.name}`);
    }
    process.exit(0);
  }

  const full = path.resolve(file);
  if (!fs.existsSync(full)) {
    console.error(`not found: ${file}`);
    process.exit(1);
  }
  const name = path.basename(full);
  const body = fs.readFileSync(full, "utf8");
  const checksum = crypto.createHash("sha256").update(body).digest("hex").slice(0, 16);

  const [existing] = await sql`
    SELECT checksum, applied_at FROM public.schema_migrations WHERE name = ${name}`;

  if (existing && !force) {
    const changed = existing.checksum !== checksum;
    console.log(
      `${name} already applied ${existing.applied_at.toISOString().slice(0, 10)}` +
        (changed ? " — but the FILE HAS CHANGED since. Re-run with --force." : ".")
    );
    process.exit(changed ? 1 : 0);
  }

  // One transaction: a migration that fails halfway leaves nothing behind.
  await sql.begin(async (tx) => {
    // --record-only backfills the ledger for a migration that was pushed before
    // this runner existed. The DDL is deliberately not executed.
    if (!recordOnly) await tx.unsafe(body);
    await tx`
      INSERT INTO public.schema_migrations (name, checksum)
      VALUES (${name}, ${checksum})
      ON CONFLICT (name) DO UPDATE SET checksum = ${checksum}, applied_at = now()`;
  });

  console.log(`${recordOnly ? "recorded (not run)" : "applied"} ${name}`);
} catch (err) {
  console.error("failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
