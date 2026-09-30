/**
 * Package purchase helpers shared by the UI and the server actions.
 *
 * Kept out of `actions.ts` deliberately: a `"use server"` module may only
 * export async functions, so a const there fails at build time (tsc doesn't
 * catch it — only the bundler does).
 *
 * Client notes 2026-09-28 §2: the admin sets a MINIMUM number of sessions and
 * the buyer chooses how many, from that minimum up. That reverses 2026-09-14's
 * "no minimum; a package is sold with exactly the sessions the admin set" —
 * the 09-28 notes are newer, so they win.
 */

/**
 * The most sessions one purchase can be for. Not a business rule — a ceiling
 * so a typo (or a forged request) can't put 10,000 sessions in a cart.
 */
export const MAX_PACKAGE_SESSIONS = 50;

/**
 * The fewest sessions a package can be bought with. Falls back to the
 * package's own size on a database the 2026-10 migration hasn't reached, which
 * is exactly what the migration sets it to.
 */
export function minSessionsOf(pkg: { min_sessions?: unknown; num_treatments?: unknown }): number {
  const min = Number(pkg.min_sessions ?? pkg.num_treatments);
  return Number.isInteger(min) && min > 0 ? min : 1;
}

/** Whether `count` is a number of sessions the buyer may choose for this package. */
export function isValidSessionCount(count: unknown, minSessions: number): count is number {
  return (
    typeof count === "number" &&
    Number.isInteger(count) &&
    count >= minSessions &&
    count <= Math.max(minSessions, MAX_PACKAGE_SESSIONS)
  );
}

/**
 * A "customer chooses" package (the Starter package) is bought for one field,
 * picked at checkout: Heali All, a whole treatment type, or one specialty. The
 * choice travels between the dialog and the server as a single string.
 */
export const SCOPE_ALL = "all";
export const scopeForDomain = (id: string) => `domain:${id}`;
export const scopeForSpecialty = (id: string) => `specialty:${id}`;

export type ParsedScope =
  | { kind: "all" }
  | { kind: "domain"; id: string }
  | { kind: "specialty"; id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseScope(value: string | null | undefined): ParsedScope | null {
  if (value === SCOPE_ALL) return { kind: "all" };
  const [kind, id] = (value ?? "").split(":");
  if ((kind === "domain" || kind === "specialty") && id && UUID.test(id)) return { kind, id };
  return null;
}

/** The choices offered at checkout, grouped by treatment type. */
export interface ScopeOptionGroup {
  domainId: string;
  domainName: string;
  specialties: { id: string; name: string }[];
}
