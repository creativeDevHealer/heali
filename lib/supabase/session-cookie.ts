/**
 * "Remember me" — client request, 2026-09.
 *
 * Supabase keeps the session in cookies that last 400 days by default. When
 * someone logs in with "remember me" unticked, this marker cookie is set. It
 * is itself a session cookie, so it disappears when the browser closes. Every
 * client that writes auth cookies (the server client, the middleware and the
 * browser client) checks it and writes those cookies without an expiry too,
 * so the whole session ends with the browser.
 *
 * Not httpOnly: the browser client has to read it, and it holds nothing secret.
 */
export const SESSION_ONLY_COOKIE = "heali-session-only";

/**
 * Cookie options with the lifetime removed, which makes a session cookie.
 *
 * A deletion (maxAge 0) is passed through untouched — stripping it would turn
 * "delete this cookie" into "keep an empty one until the browser closes".
 */
export function withoutExpiry<T extends { maxAge?: number; expires?: Date }>(options: T): T {
  if (options.maxAge !== undefined && options.maxAge <= 0) return options;
  const rest = { ...options };
  delete rest.maxAge;
  delete rest.expires;
  return rest;
}
