import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_ONLY_COOKIE, withoutExpiry } from "@/lib/supabase/session-cookie";
import {
  BECOME_PRACTITIONER_PATH,
  getPractitionerCapability,
  isPractitionerOnboardingOpen,
} from "@/lib/auth/practitioner-capability";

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
  "/income": ["practitioner", "admin"],
  // patient
  "/home": ["patient", "admin"],
  // Finishing a Google sign-up (consent + personal details) — see below.
  "/complete-profile": ["patient", "admin"],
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
// /scan is deliberately NOT here (client notes 2026-10-25): the printed card is
// scanned in the treatment room, and a patient who isn't signed in identifies
// their booking by email or phone instead (app/(public)/scan/[code]).
// /become-practitioner (client notes 2026-10-25) — a signed-out visitor logs in
// first and comes back to it; the page itself turns away anyone but a patient.
const AUTH_ONLY_PREFIXES = ["/survey", BECOME_PRACTITIONER_PATH];
const AUTH_PAGES = ["/login", "/register"];

// A patient account that hasn't finished registering — a Google sign-up with no
// consent or personal details yet (PRD §5.2, §6.1) — is held on this page until
// it has. It's held from every protected route, the auth pages and the landing
// page, and from the places a patient books, buys or claims from; browsing the
// public site stays open.
const COMPLETE_PROFILE = "/complete-profile";
const COMPLETION_GATED_PREFIXES = ["/packages", "/gift", "/claim"];
const isBookingPage = (pathname: string) => /^\/practitioners\/[^/]+\/book(?:\/|$)/.test(pathname);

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

  // Refresh session — required by @supabase/ssr. A failure here (Supabase
  // unreachable, say) must not become a 500 on every page: the request carries
  // on as signed out, which only ever narrows what it can reach.
  let user: User | null = null;
  try {
    const { data } = await supabase.auth.getUser();
    user = data.user;
  } catch (err) {
    console.error("[middleware] auth check failed:", err);
  }

  const pathname = request.nextUrl.pathname;
  const matchedPrefix = matchRoleRoute(pathname);
  const isAuthOnly = AUTH_ONLY_PREFIXES.some((p) => prefixMatches(pathname, p));
  const isProtected = !!matchedPrefix || isAuthOnly;
  const isAuthPage = AUTH_PAGES.some((p) => pathname.startsWith(p));
  const isCompletionGated =
    COMPLETION_GATED_PREFIXES.some((p) => prefixMatches(pathname, p)) || isBookingPage(pathname);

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

  // Load role / onboarding / blocked state once, only when needed. A failed
  // lookup leaves `profile` null, which the role check below treats as "no
  // access" — never as "no restrictions".
  const needProfile =
    !!user && (isProtected || isAuthPage || pathname === "/" || isCompletionGated);
  let profile: { role: string; onboarding_completed: boolean; is_blocked: boolean } | null = null;
  if (needProfile) {
    try {
      const { data, error } = await supabase
        .from("users")
        .select("role, onboarding_completed, is_blocked")
        .eq("id", user!.id)
        .maybeSingle();
      if (error) console.error("[middleware] users lookup failed:", error.message);
      profile = data ?? null;
    } catch (err) {
      console.error("[middleware] users lookup failed:", err);
    }
  }

  // Blocked accounts: terminate the session and bounce to login. signOut()
  // clears the cookies onto supabaseResponse, which redirectTo() copies across,
  // so the next request is unauthenticated (no redirect loop).
  if (profile?.is_blocked) {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.error("[middleware] signing out a blocked account failed:", err);
    }
    return redirectTo("/login", "blocked=1");
  }

  // An unfinished patient account (see COMPLETE_PROFILE) goes to finish it
  // first. Where they were headed rides along, so completing continues there.
  if (
    profile?.role === "patient" &&
    !profile.onboarding_completed &&
    !prefixMatches(pathname, COMPLETE_PROFILE) &&
    (isProtected || isAuthPage || pathname === "/" || isCompletionGated)
  ) {
    const rawNext = isAuthPage ? request.nextUrl.searchParams.get("next") : null;
    const destination =
      isAuthPage || pathname === "/"
        ? rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//")
          ? rawNext
          : null
        : pathname + request.nextUrl.search;
    return redirectTo(
      COMPLETE_PROFILE,
      destination ? `next=${encodeURIComponent(destination)}` : ""
    );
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
      // (An unfinished account was already sent to COMPLETE_PROFILE above.)
      // Client notes 2026-10-25 — a patient opening the therapist registration
      // form joins with the account they're signed in to instead of being
      // bounced home.
      if (prefixMatches(pathname, "/register/practitioner")) {
        return redirectTo(BECOME_PRACTITIONER_PATH);
      }
      return redirectTo("/home");
    }
  }

  // Client notes 2026-10-25 — a patient who also joined as a therapist keeps
  // role 'patient' (lib/auth/practitioner-capability.ts explains why); their
  // practitioner profile is what opens the therapist routes to them. Like a
  // therapist who hasn't finished onboarding, a profile still in draft is held
  // in the wizard. Looked up only for a patient on a therapist route.
  if (
    matchedPrefix &&
    profile?.role === "patient" &&
    ROUTE_ROLES[matchedPrefix].includes("practitioner")
  ) {
    const capability = await getPractitionerCapability(supabase, user!.id);
    if (capability) {
      if (
        isPractitionerOnboardingOpen(capability.verificationStatus) &&
        !prefixMatches(pathname, "/practitioner-onboarding")
      ) {
        return redirectTo("/practitioner-onboarding");
      }
      return supabaseResponse;
    }
  }

  // Role gating: a matched protected route the caller's role can't access ->
  // landing. So does a signed-in user whose role couldn't be established — no
  // users row, or a lookup that failed — rather than skipping the check.
  if (matchedPrefix && (!profile || !ROUTE_ROLES[matchedPrefix].includes(profile.role))) {
    return redirectTo("/");
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|fonts|icons|images|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
