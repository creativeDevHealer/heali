import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_ONLY_COOKIE, withoutExpiry } from "@/lib/supabase/session-cookie";

// Every protected route prefix mapped to the roles allowed to access it.
// `admin` is allowed everywhere. Keep this in sync with the route groups.
const ROUTE_ROLES: Record<string, string[]> = {
  "/admin": ["admin"],
  // practitioner
  "/dashboard": ["practitioner", "admin"],
  "/profile": ["practitioner", "admin"],
  "/availability": ["practitioner", "admin"],
  "/my-patients": ["practitioner", "admin"],
  "/practitioner-onboarding": ["practitioner", "admin"],
  "/practitioner-articles": ["practitioner", "admin"],
  "/practitioner-messages": ["practitioner", "admin"],
  "/my-reviews": ["practitioner", "admin"],
  // patient
  "/home": ["patient", "admin"],
  // /onboarding is gone (#13, #15) — replaced by the post-verification choice
  // screen and the standalone questionnaire.
  "/welcome": ["patient", "admin"],
  // /questionnaire is deliberately NOT here: the Heali Assistant helps first
  // and asks for an account only when the visitor goes to book (client
  // request, 2026-09).
  "/patient-profile": ["patient", "admin"],
  "/patient-messages": ["patient", "admin"],
  "/my-treatments": ["patient", "admin"],
  "/wallet": ["patient", "admin"],
  "/favorites": ["patient", "admin"],
};
// Require any authenticated user (row-level ownership is enforced in the action).
const AUTH_ONLY_PREFIXES = ["/scan", "/survey"];
const AUTH_PAGES = ["/login", "/register"];

const prefixMatches = (pathname: string, p: string) =>
  pathname === p || pathname.startsWith(p + "/");
const matchRoleRoute = (pathname: string) =>
  Object.keys(ROUTE_ROLES).find((p) => prefixMatches(pathname, p));

const supabaseConfigured =
  !!process.env.NEXT_PUBLIC_SUPABASE_URL &&
  !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export async function middleware(request: NextRequest) {
  // Skip all auth logic until Supabase is configured
  if (!supabaseConfigured) {
    return NextResponse.next({ request });
  }

  // Supabase sends the user to its Site URL — the home page — with the
  // one-time login code whenever the requested return address isn't on its
  // allow list. Hand the code on to the callback so the login still completes
  // instead of silently leaving the user signed out.
  if (request.nextUrl.pathname === "/" && request.nextUrl.searchParams.has("code")) {
    const callback = request.nextUrl.clone();
    callback.pathname = "/auth/callback";
    return NextResponse.redirect(callback);
  }

  let supabaseResponse = NextResponse.next({ request });
  // "Remember me" unticked: refreshed auth cookies stay session cookies.
  const sessionOnly = request.cookies.get(SESSION_ONLY_COOKIE)?.value === "1";

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(
              name,
              value,
              sessionOnly ? withoutExpiry(options) : options
            )
          );
        },
      },
    }
  );

  // Refresh session — required by @supabase/ssr
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;
  const matchedPrefix = matchRoleRoute(pathname);
  const isAuthOnly = AUTH_ONLY_PREFIXES.some((p) => prefixMatches(pathname, p));
  const isProtected = !!matchedPrefix || isAuthOnly;
  const isAuthPage = AUTH_PAGES.some((p) => pathname.startsWith(p));

  // Build a redirect that carries over any auth cookies set on supabaseResponse
  // (so a session refresh — or signOut() below — is preserved through the redirect).
  const redirectTo = (path: string, search = "") => {
    const url = request.nextUrl.clone();
    url.pathname = path;
    url.search = search;
    const res = NextResponse.redirect(url);
    supabaseResponse.cookies.getAll().forEach((c) => res.cookies.set(c));
    return res;
  };

  // Unauthenticated users may not reach protected routes. Where they were
  // going rides along, so logging in continues there instead of dropping them
  // on their role home.
  if (isProtected && !user) {
    return redirectTo(
      "/login",
      `next=${encodeURIComponent(pathname + request.nextUrl.search)}`
    );
  }

  // Load role / onboarding / blocked state once, only when needed.
  const needProfile = !!user && (isProtected || isAuthPage || pathname === "/");
  let profile: { role: string; onboarding_completed: boolean; is_blocked: boolean } | null = null;
  if (needProfile) {
    const { data } = await supabase
      .from("users")
      .select("role, onboarding_completed, is_blocked")
      .eq("id", user!.id)
      .single();
    profile = data;
  }

  // Blocked accounts: terminate the session and bounce to login. signOut()
  // clears the cookies onto supabaseResponse, which redirectTo() copies across,
  // so the next request is unauthenticated (no redirect loop).
  if (profile?.is_blocked) {
    await supabase.auth.signOut();
    return redirectTo("/login", "blocked=1");
  }

  // Authenticated users on auth pages / landing -> their role home.
  if ((isAuthPage || pathname === "/") && profile) {
    // An auth page reached with `?next=` (e.g. "log in to an existing account"
    // on the business page) sends an already signed-in user on to that page
    // rather than to their role home. Same-origin paths only. A therapist who
    // hasn't finished onboarding still has to finish it first.
    const rawNext = request.nextUrl.searchParams.get("next");
    const safeNext =
      rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : null;
    if (
      isAuthPage &&
      safeNext &&
      !(profile.role === "practitioner" && !profile.onboarding_completed)
    ) {
      const target = new URL(safeNext, request.url);
      return redirectTo(target.pathname, target.search);
    }

    if (profile.role === "admin") {
      if (isAuthPage) return redirectTo("/admin");
    } else if (profile.role === "practitioner") {
      if (!profile.onboarding_completed) {
        if (!prefixMatches(pathname, "/practitioner-onboarding")) {
          return redirectTo("/practitioner-onboarding");
        }
      } else if (isAuthPage) {
        return redirectTo("/dashboard");
      }
    } else if (profile.role === "patient") {
      if (!profile.onboarding_completed) {
        return redirectTo("/welcome");
      }
      return redirectTo("/home");
    }
  }

  // Role gating: a matched protected route the caller's role can't access -> landing.
  if (matchedPrefix && profile && !ROUTE_ROLES[matchedPrefix].includes(profile.role)) {
    return redirectTo("/");
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|fonts|icons|images|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
