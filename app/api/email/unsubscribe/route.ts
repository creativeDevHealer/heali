import { NextResponse, type NextRequest } from "next/server";
import { isValidUnsubscribeToken, setMarketingOptOut, isValidNewsletterUnsubscribeToken, setNewsletterOptOut } from "@/lib/email/marketing";

/**
 * One-click unsubscribe (RFC 8058) — where the List-Unsubscribe header on the
 * lifecycle emails points (lib/email/marketing.ts). The mail client POSTs
 * `List-Unsubscribe=One-Click` here; the account and its signed token ride in
 * the query string.
 */
export async function POST(request: NextRequest) {
  const signupId = request.nextUrl.searchParams.get("n");
  if (signupId) {
    const token = request.nextUrl.searchParams.get("t") ?? "";
    if (!isValidNewsletterUnsubscribeToken(signupId, token)) {
      return NextResponse.json({ success: false }, { status: 400 });
    }
    const saved = await setNewsletterOptOut(signupId);
    return NextResponse.json({ success: saved }, { status: saved ? 200 : 500 });
  }
  const userId = request.nextUrl.searchParams.get("u") ?? "";
  const token = request.nextUrl.searchParams.get("t") ?? "";
  if (!isValidUnsubscribeToken(userId, token)) {
    return NextResponse.json({ success: false }, { status: 400 });
  }
  const saved = await setMarketingOptOut(userId, true);
  return NextResponse.json({ success: saved }, { status: saved ? 200 : 500 });
}

/**
 * Opened in a browser instead: the page, which asks before changing anything —
 * link scanners follow GETs, and must not unsubscribe anyone.
 */
export function GET(request: NextRequest) {
  const page = request.nextUrl.clone();
  page.pathname = page.searchParams.has("n") ? "/newsletter-unsubscribe" : "/unsubscribe";
  return NextResponse.redirect(page);
}
