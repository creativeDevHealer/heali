/**
 * Google Analytics events (admin requirements, 2026-09: "full Google Analytics
 * integration").
 *
 * The base tag in components/analytics/google-analytics.tsx records page
 * views — GA4's enhanced measurement also counts client-side navigations, so
 * nothing here sends page_view (doing both would double count). What the base
 * tag can't see is what people DO, so the key conversions are reported here
 * as GA4 events, using GA's recommended names where one exists.
 *
 * A no-op when GA isn't loaded (no NEXT_PUBLIC_GA_ID, blocked by an extension),
 * so calling it can never break a flow.
 */

type Gtag = (command: "event", name: string, params?: Record<string, unknown>) => void;

export function trackEvent(name: string, params: Record<string, unknown> = {}): void {
  if (typeof window === "undefined") return;
  const gtag = (window as unknown as { gtag?: Gtag }).gtag;
  if (typeof gtag !== "function") return;
  try {
    gtag("event", name, params);
  } catch {
    // Analytics must never interrupt the user.
  }
}

/** Every money value is shekels. */
export const GA_CURRENCY = "ILS";
