/**
 * Where to continue after a Google sign-in that started mid-flow — patient
 * notes P40–P44, QA 2026-09-28.
 *
 * Email sign-up and log-in carry the destination in `?next=`, but Google's
 * round trip always returns to /auth/callback, and adding a query string there
 * would need every variant on Supabase's Redirect URLs list. So the checkout
 * gate leaves the path in this short-lived cookie before handing over to
 * Google, and the callback sends a patient back to it — the same appointment,
 * ready to pay — instead of their home page.
 *
 * Not httpOnly: it is written by the browser, and it holds nothing secret.
 * Only same-origin paths are ever written or followed.
 */
export const RETURN_PATH_COOKIE = "heali-return-path";

/** Long enough to finish a Google sign-in, short enough not to linger. */
const MAX_AGE_SECONDS = 15 * 60;

/** A path on this site ("/x"), never "//host" or "/\host". Anything else is null. */
export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value || value.length > 2000) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  return value;
}

/** Browser only: remember `path` for the Google round trip. */
export function rememberReturnPath(path: string): void {
  const safe = safeReturnPath(path);
  if (!safe || typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  // Lax still travels with the top-level redirect back from Google.
  document.cookie = `${RETURN_PATH_COOKIE}=${encodeURIComponent(safe)}; Path=/; Max-Age=${MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
}

/** The remembered path from the raw cookie value, or null when absent or unsafe. */
export function readReturnPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    return safeReturnPath(decodeURIComponent(raw));
  } catch {
    return null;
  }
}

/** Pages that are themselves part of signing in — never sent back to. */
const AUTH_PAGES = ["/login", "/register", "/forgot-password", "/verify-email", "/auth", "/complete-profile"];

/**
 * The header's "Login" link from `pathname` — it carries the page as `?next=`
 * so logging in mid-checkout returns to it (QA 2026-09-28), except from the
 * home page and the sign-in pages themselves.
 */
export function loginHrefFor(pathname: string | null | undefined): string {
  const path = safeReturnPath(pathname);
  if (!path || path === "/" || AUTH_PAGES.some((p) => path === p || path.startsWith(`${p}/`))) {
    return "/login";
  }
  return `/login?next=${encodeURIComponent(path)}`;
}
