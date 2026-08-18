// Shared env reader for the maintenance scripts.
//
// These scripts run under plain `node`, not Next.js, so nothing populates
// process.env for them — they parse the env file off disk themselves.
// We prefer .env.local (Next.js convention, gitignored) and fall back to
// .env, so whichever one the developer actually keeps works.
import { readFileSync } from "node:fs";

const CANDIDATES = [".env.local", ".env"];

function loadRaw() {
  const tried = [];
  for (const name of CANDIDATES) {
    try {
      return readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
      tried.push(name);
    }
  }
  throw new Error(
    `No env file found (looked for ${tried.join(", ")} in the repo root). ` +
      `Copy .env.example to .env.local and fill in DATABASE_URL.`
  );
}

const raw = loadRaw();

/** Read a key out of the env file. Strips surrounding quotes. */
export function env(key) {
  return raw
    .match(new RegExp(`^${key}=(.*)$`, "m"))?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, "");
}

/** Same as env(), but throws a clear error instead of handing back undefined. */
export function requireEnv(key) {
  const value = env(key);
  if (!value) throw new Error(`${key} is missing or empty in your env file.`);
  return value;
}
