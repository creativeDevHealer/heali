/**
 * Merges per-namespace i18n fragments into messages/he.json and messages/en.json.
 *
 * The extraction runs many agents in parallel, and letting each of them write the
 * two shared message files would have them clobbering one another. Instead each
 * emits a fragment of the shape:
 *
 *   { "he": { "<namespace>": { ... } }, "en": { "<namespace>": { ... } } }
 *
 * and this script is the single writer. It refuses to merge anything whose he/en
 * key sets disagree, because a key present in one locale and missing in the other
 * renders as the raw key path to the user.
 *
 * Usage: node scripts/merge-i18n-fragments.mjs <fragment-dir> [--dry-run]
 */
import fs from "node:fs";
import path from "node:path";

const [dirArg, ...flags] = process.argv.slice(2);
if (!dirArg) {
  console.error("usage: node scripts/merge-i18n-fragments.mjs <fragment-dir> [--dry-run]");
  process.exit(1);
}
const dryRun = flags.includes("--dry-run");

const fragmentDir = path.resolve(dirArg);
if (!fs.existsSync(fragmentDir)) {
  console.error(`fragment directory not found: ${fragmentDir}`);
  process.exit(1);
}

/** Every leaf path in an object, dotted. */
function leafKeys(value, prefix = "") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [prefix];
  return Object.entries(value).flatMap(([k, v]) =>
    leafKeys(v, prefix ? `${prefix}.${k}` : k)
  );
}

/** Deep merge that reports collisions rather than silently overwriting. */
function mergeInto(target, source, trail, collisions) {
  for (const [key, value] of Object.entries(source)) {
    const here = trail ? `${trail}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      target[key] ??= {};
      if (typeof target[key] !== "object") {
        collisions.push(`${here} — existing scalar replaced by object`);
        target[key] = {};
      }
      mergeInto(target[key], value, here, collisions);
    } else {
      if (key in target && target[key] !== value) {
        collisions.push(`${here} — "${target[key]}" → "${value}"`);
      }
      target[key] = value;
    }
  }
}

const fragments = fs
  .readdirSync(fragmentDir)
  .filter((f) => f.endsWith(".json"))
  .sort();

if (fragments.length === 0) {
  console.error("no fragments found");
  process.exit(1);
}

const he = JSON.parse(fs.readFileSync("messages/he.json", "utf8"));
const en = JSON.parse(fs.readFileSync("messages/en.json", "utf8"));

const collisions = [];
const rejected = [];
let merged = 0;

for (const file of fragments) {
  const full = path.join(fragmentDir, file);
  let fragment;
  try {
    fragment = JSON.parse(fs.readFileSync(full, "utf8"));
  } catch (err) {
    rejected.push(`${file}: invalid JSON — ${err.message}`);
    continue;
  }

  if (!fragment.he || !fragment.en) {
    rejected.push(`${file}: missing "he" or "en" top-level tree`);
    continue;
  }

  const heKeys = leafKeys(fragment.he).sort();
  const enKeys = leafKeys(fragment.en).sort();
  const missingEn = heKeys.filter((k) => !enKeys.includes(k));
  const missingHe = enKeys.filter((k) => !heKeys.includes(k));
  if (missingEn.length || missingHe.length) {
    rejected.push(
      `${file}: key sets disagree — missing in en: [${missingEn.join(", ")}], missing in he: [${missingHe.join(", ")}]`
    );
    continue;
  }

  mergeInto(he, fragment.he, "", collisions);
  mergeInto(en, fragment.en, "", collisions);
  merged++;
  console.log(`merged ${file} (${heKeys.length} keys)`);
}

if (rejected.length > 0) {
  console.error("\nREJECTED:");
  for (const r of rejected) console.error("  " + r);
}
if (collisions.length > 0) {
  console.warn("\nOVERWRITES (existing key re-defined):");
  for (const c of collisions) console.warn("  " + c);
}

const finalHe = leafKeys(he).sort();
const finalEn = leafKeys(en).sort();
const drift = [
  ...finalHe.filter((k) => !finalEn.includes(k)).map((k) => `missing in en: ${k}`),
  ...finalEn.filter((k) => !finalHe.includes(k)).map((k) => `missing in he: ${k}`),
];

if (drift.length > 0) {
  console.error("\nPARITY FAILURE — not writing:");
  for (const d of drift) console.error("  " + d);
  process.exit(1);
}

console.log(`\n${merged}/${fragments.length} fragments merged. Total keys: ${finalHe.length} (he and en in parity).`);

if (dryRun) {
  console.log("dry run — messages not written.");
} else {
  fs.writeFileSync("messages/he.json", JSON.stringify(he, null, 2) + "\n");
  fs.writeFileSync("messages/en.json", JSON.stringify(en, null, 2) + "\n");
  console.log("messages/he.json and messages/en.json updated.");
}

if (rejected.length > 0) process.exitCode = 1;
