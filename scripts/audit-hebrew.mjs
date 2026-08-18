/**
 * Reports remaining hardcoded Hebrew, split by how it reaches the user.
 *
 * Comments are stripped first so the count reflects user-visible copy rather
 * than annotations, and the buckets exist because each needs a different fix:
 * a .tsx string is a t() call, a server-action string needs getTranslations,
 * and a lib/ constant may be data that should stay Hebrew.
 *
 * Usage: node scripts/audit-hebrew.mjs [--list]
 */
import fs from "node:fs";
import path from "node:path";

const showFiles = process.argv.includes("--list");
const HEBREW = /[֐-׿][֐-׿\s0-9,.\-׳״!?()/]*/g;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".next") continue;
      walk(full, out);
    } else if (/\.(tsx|ts)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function bucketFor(file) {
  const f = file.replaceAll("\\", "/");
  if (f.includes("/lib/email/") || f.includes("/lib/inngest/")) return "email+jobs";
  if (f.includes("/lib/validations/")) return "validation schemas";
  if (f.includes("/lib/csv/")) return "csv exports";
  if (f.startsWith("lib/") || f.includes("/lib/")) return "lib (mostly data)";
  if (f.endsWith("actions.ts")) return "server actions";
  if (f.endsWith(".ts")) return "other .ts";
  return "components (.tsx)";
}

const buckets = new Map();
for (const file of [...walk("app"), ...walk("components"), ...walk("lib")]) {
  const src = fs.readFileSync(file, "utf8");
  const stripped = src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  const hits = stripped.match(HEBREW) ?? [];
  if (hits.length === 0) continue;
  const key = bucketFor(file);
  if (!buckets.has(key)) buckets.set(key, []);
  buckets.get(key).push({ file, n: hits.length });
}

let total = 0;
const ordered = [...buckets.entries()].sort(
  (a, b) => b[1].reduce((s, r) => s + r.n, 0) - a[1].reduce((s, r) => s + r.n, 0)
);

for (const [bucket, rows] of ordered) {
  const n = rows.reduce((s, r) => s + r.n, 0);
  total += n;
  console.log(`\n${bucket}: ${n} fragments across ${rows.length} files`);
  if (showFiles) {
    for (const r of rows.sort((a, b) => b.n - a.n)) {
      console.log("  ", String(r.n).padStart(4), r.file);
    }
  }
}
console.log(`\nTOTAL: ${total}`);
