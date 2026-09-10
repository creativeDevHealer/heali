import { createBrowserClient } from "@supabase/ssr";
import { SESSION_ONLY_COOKIE, withoutExpiry } from "./session-cookie";

type CookieToSet = {
  name: string;
  value: string;
  options: { path?: string; domain?: string; maxAge?: number; expires?: Date; sameSite?: boolean | "lax" | "strict" | "none"; secure?: boolean };
};

function readCookies() {
  return document.cookie
    .split("; ")
    .filter(Boolean)
    .map((pair) => {
      const i = pair.indexOf("=");
      return {
        name: decodeURIComponent(pair.slice(0, i)),
        value: decodeURIComponent(pair.slice(i + 1)),
      };
    });
}

function writeCookie({ name, value, options }: CookieToSet) {
  let cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; Path=${options.path ?? "/"}`;
  if (options.maxAge !== undefined) cookie += `; Max-Age=${options.maxAge}`;
  if (options.expires) cookie += `; Expires=${options.expires.toUTCString()}`;
  if (options.domain) cookie += `; Domain=${options.domain}`;
  if (options.sameSite) {
    cookie += `; SameSite=${options.sameSite === true ? "Strict" : options.sameSite}`;
  }
  if (options.secure) cookie += "; Secure";
  document.cookie = cookie;
}

export function createClient() {
  // "Remember me" unticked (lib/supabase/session-cookie.ts). @supabase/ssr
  // always gives auth cookies a 400-day lifetime and ignores a maxAge
  // override, so a token refresh in the browser would quietly make the session
  // persistent again. In that case only, the cookies are written here, without
  // an expiry. Everyone else keeps the library's own cookie handling.
  const sessionOnly =
    typeof document !== "undefined" &&
    document.cookie.split("; ").includes(`${SESSION_ONLY_COOKIE}=1`);

  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    sessionOnly
      ? {
          cookies: {
            getAll: readCookies,
            setAll: (cookies: CookieToSet[]) =>
              cookies.forEach((c) => writeCookie({ ...c, options: withoutExpiry(c.options) })),
          },
        }
      : undefined
  );
}
