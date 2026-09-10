import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { cache } from "react";
import { SESSION_ONLY_COOKIE, withoutExpiry } from "./session-cookie";

/**
 * @param options.sessionOnly — write auth cookies without an expiry ("remember
 *   me" unticked). Defaults to whatever the marker cookie says, so every later
 *   token refresh keeps the choice; sign-in passes it explicitly because the
 *   marker it has just set isn't readable until the next request.
 */
export async function createClient(options?: { sessionOnly?: boolean }) {
  const cookieStore = await cookies();
  const sessionOnly =
    options?.sessionOnly ?? cookieStore.get(SESSION_ONLY_COOKIE)?.value === "1";

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, sessionOnly ? withoutExpiry(options) : options)
            );
          } catch {
            // Server Component — cookie setting is a no-op
          }
        },
      },
    }
  );
}

/**
 * Cached getUser() — deduplicates multiple calls within a single
 * server request (Server Components, Server Actions, API routes).
 */
export const getUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
});
