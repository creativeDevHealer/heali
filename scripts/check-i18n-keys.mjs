/**
 * Verifies that every t() key referenced in source resolves in both locales,
 * and that the values' ICU placeholders match the arguments passed to them.
 *
 * Neither failure breaks the build — next-intl renders the raw key path to the
 * user instead, which is the kind of defect that only surfaces in whichever
 * language nobody on the team reads. A placeholder mismatch fails exactly the
 * same way as a missing key, and is easier to introduce: renaming {reason} to
 * {error} in the message leaves the call site compiling and the type checker
 * silent. This makes both a one-command check.
 *
 * Usage: node scripts/check-i18n-keys.mjs
 */
import fs from "node:fs";
import path from "node:path";

const he = JSON.parse(fs.readFileSync("messages/he.json", "utf8"));
const en = JSON.parse(fs.readFileSync("messages/en.json", "utf8"));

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

/**
 * A namespace may itself be a dotted path — getTranslations("contentPages.about")
 * scopes to that subtree, and t("eyebrow") then resolves contentPages.about.eyebrow.
 */
function lookup(tree, namespace, key) {
  let value = tree;
  for (const part of `${namespace}.${key}`.split(".")) value = value?.[part];
  return value;
}

const files = [...walk("app"), ...walk("components")];
const missing = [];
const mismatched = [];
let checked = 0;

/** The {placeholders} an ICU message expects, ignoring escaped '{'. */
function placeholdersIn(message) {
  return new Set(
    [...message.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((m) => m[1])
  );
}

/**
 * The argument names in a t("key", { … }) call.
 *
 * Deliberately shallow: it reads the top-level keys of the object literal and
 * gives up on anything it cannot parse confidently, because a false alarm here
 * would train people to ignore the output.
 */
function argumentsIn(source, from) {
  const rest = source.slice(from);
  const opening = rest.match(/^\s*,\s*\{/);
  if (!opening) return null;
  let depth = 0;
  let end = -1;
  for (let i = opening[0].length - 1; i < rest.length; i++) {
    if (rest[i] === "{") depth++;
    else if (rest[i] === "}") {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1) return null;
  const body = rest.slice(opening[0].length, end);
  // Only the keys at depth 0 of this literal.
  const names = new Set();
  let nested = 0;
  for (const part of body.split(",")) {
    const opens = (part.match(/[{[(]/g) ?? []).length;
    const closes = (part.match(/[}\])]/g) ?? []).length;
    if (nested === 0) {
      // `{ amount: total }` and the shorthand `{ amount }` both count.
      const named = part.match(/^\s*(\w+)\s*:/);
      if (named) names.add(named[1]);
      else {
        const shorthand = part.match(/^\s*(\w+)\s*$/);
        if (shorthand) names.add(shorthand[1]);
      }
    }
    nested += opens - closes;
  }
  return names;
}

for (const file of files) {
  const src = fs.readFileSync(file, "utf8");

  // Map each translator binding to the namespace it was created with, so a file
  // holding several (t, tAuth, tCommon) is resolved per-binding.
  const bindings = {};
  const bindingRe =
    /const\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*"([^"]+)"\s*\)/g;
  for (const m of src.matchAll(bindingRe)) bindings[m[1]] = m[2];
  if (Object.keys(bindings).length === 0) continue;

  for (const [binding, namespace] of Object.entries(bindings)) {
    // Matches t("key") and t.rich("key"); dynamic keys such as t(variable) are
    // skipped by design — they cannot be checked statically.
    const callRe = new RegExp(`\\b${binding}(?:\\.rich)?\\(\\s*"([^"]+)"`, "g");
    for (const m of src.matchAll(callRe)) {
      const key = m[1];
      // t("items." + key + ".q") — the literal is only a prefix of a runtime
      // key, so there is nothing static to resolve.
      if (key.endsWith(".")) continue;
      checked++;
      const heValue = lookup(he, namespace, key);
      const enValue = lookup(en, namespace, key);
      if (typeof heValue !== "string") {
        missing.push(`${file} → he.${namespace}.${key}`);
      }
      if (typeof enValue !== "string") {
        missing.push(`${file} → en.${namespace}.${key}`);
      }

      // Placeholder agreement, for the calls that pass arguments at all.
      const args = argumentsIn(src, m.index + m[0].length);
      if (!args) continue;
      for (const [locale, value] of [
        ["he", heValue],
        ["en", enValue],
      ]) {
        if (typeof value !== "string") continue;
        const expected = placeholdersIn(value);
        const unsupplied = [...expected].filter((name) => !args.has(name));
        if (unsupplied.length > 0) {
          mismatched.push(
            `${file} → ${locale}.${namespace}.${key} expects {${unsupplied.join("}, {")}} ` +
              `but the call passes ${args.size ? "{" + [...args].join("}, {") + "}" : "nothing"}`
          );
        }
      }
    }
  }
}

console.log(`checked ${checked} static t() references across ${files.length} files`);
if (missing.length > 0) {
  console.error(`\n${missing.length} UNRESOLVED:`);
  for (const m of missing) console.error("  " + m);
}
if (mismatched.length > 0) {
  console.error(`\n${mismatched.length} PLACEHOLDER MISMATCH:`);
  for (const m of mismatched) console.error("  " + m);
}
if (missing.length > 0 || mismatched.length > 0) process.exit(1);
console.log("all resolve in both locales, and placeholders match.");
