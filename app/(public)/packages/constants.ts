/**
 * Package purchase helpers shared by the UI and the server actions.
 *
 * Kept out of `actions.ts` deliberately: a `"use server"` module may only
 * export async functions, so a const there fails at build time (tsc doesn't
 * catch it — only the bundler does).
 *
 * There is no minimum number of sessions (client, 2026-09-14): a package is
 * sold with exactly the sessions the admin configured on it.
 */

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
