/**
 * Gift constants shared by the wizard UI and the server action.
 *
 * These live outside actions.ts deliberately: a `"use server"` module may only
 * export async functions, so exporting a const array or number from there
 * fails at build time (tsc doesn't catch it — only the bundler does).
 */

/**
 * #64 — the four gift types. "all" is open credit; the rest are restricted.
 *
 * Keys only. The labels an admin can edit live in `platform_settings` and come
 * back from `fetchGiftConfig` already in the reader's language; these keys are
 * what the wizard shows for the moment before that arrives, resolved through
 * `t()` at render.
 */
export const GIFT_PACKAGES = [
  { key: "all" },
  { key: "birth" },
  { key: "reserve" },
  { key: "couples" },
] as const;

export type GiftPackageKey = (typeof GIFT_PACKAGES)[number]["key"];

/**
 * Minimum credit per employee (#64). One ₪250 credit since client notes
 * 2026-10-20; the DB check constraint (₪150) stays below it.
 */
export const MIN_GIFT_AMOUNT = 250;

/** #64 — the preset amounts offered before "custom". */
export const AMOUNT_PRESETS = [250, 500, 750] as const;
