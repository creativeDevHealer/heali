/**
 * Package purchase constants shared by the UI and the server actions.
 *
 * Kept out of `actions.ts` deliberately: a `"use server"` module may only
 * export async functions, so a const there fails at build time (tsc doesn't
 * catch it — only the bundler does).
 */

/** P63 — the minimum number of sessions in a package purchase. */
export const MIN_PACKAGE_SESSIONS = 5;
