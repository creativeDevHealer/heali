import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Records one visit for the admin dashboard's daily-visitor chart (#81).
 *
 * Called at most once per browser per day by <VisitTracker />. The table's
 * (visitor_id, visited_on) constraint makes a repeat call a no-op update
 * rather than a duplicate, so the client-side guard is an optimisation, not
 * the thing that keeps the count honest.
 *
 * The visitor id is a first-party cookie holding a random value. It is not
 * derived from the user, the IP or the user-agent, carries nothing
 * identifying, and is only ever compared against itself to answer "was this
 * the same browser?".
 */

const VISITOR_COOKIE = "heali_vid";
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

function newVisitorId(): string {
  return crypto.randomUUID();
}

export async function POST() {
  try {
    const cookieStore = await cookies();
    const existing = cookieStore.get(VISITOR_COOKIE)?.value;
    const visitorId = existing ?? newVisitorId();

    // Who is visiting. A signed-out visitor is a guest; admins are skipped
    // entirely so the team's own traffic never shows up as demand.
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    let audience: "practitioner" | "patient" | "guest" = "guest";
    let userId: string | null = null;

    if (user) {
      const { data: row } = await supabase
        .from("users")
        .select("id, role")
        .eq("id", user.id)
        .maybeSingle();

      const role = row?.role as string | undefined;
      if (role === "admin") {
        return NextResponse.json({ recorded: false });
      }
      if (role === "practitioner" || role === "patient") {
        audience = role;
        userId = row!.id as string;
      }
    }

    // Server-side date, so a browser with a skewed clock or an unusual
    // timezone cannot land a visit on the wrong day of the chart.
    const visitedOn = new Date().toISOString().slice(0, 10);

    const admin = createAdminClient();
    // A visitor who arrives signed out and signs in later the same day should
    // be counted in their real audience, so the conflict path overwrites —
    // except when the new read is "guest", which would otherwise demote a
    // known visitor when they open a public page in the same session.
    const { error } = await admin.from("site_visits").upsert(
      { visitor_id: visitorId, visited_on: visitedOn, audience, user_id: userId },
      { onConflict: "visitor_id,visited_on", ignoreDuplicates: audience === "guest" }
    );

    if (error) {
      console.error("[analytics/visit] upsert failed:", error);
      return NextResponse.json({ recorded: false }, { status: 200 });
    }

    const response = NextResponse.json({ recorded: true });
    if (!existing) {
      response.cookies.set(VISITOR_COOKIE, visitorId, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: ONE_YEAR_SECONDS,
      });
    }
    return response;
  } catch (err) {
    // Analytics must never break a page. Swallow and report nothing recorded.
    console.error("[analytics/visit] threw:", err);
    return NextResponse.json({ recorded: false }, { status: 200 });
  }
}
