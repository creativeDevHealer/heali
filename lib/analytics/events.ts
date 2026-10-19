import { hasConsent } from "./consent";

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
 * The same call also reports the matching standard event to the Meta and
 * TikTok pixels (Privacy Policy §15.4), so call sites never need to know which
 * advertising tools exist. Those only run when the visitor granted marketing
 * consent — components/analytics/marketing-pixels.tsx doesn't load the pixels
 * otherwise, and the check below covers a consent withdrawn mid-visit.
 *
 * A no-op when GA isn't loaded (no NEXT_PUBLIC_GA_ID, blocked by an extension),
 * so calling it can never break a flow.
 */

type Gtag = (command: "event", name: string, params?: Record<string, unknown>) => void;
type Fbq = (command: "track", name: string, params?: Record<string, unknown>) => void;
type Ttq = { track?: (name: string, params?: Record<string, unknown>) => void };

/**
 * GA event → the pixels' standard event of the same meaning. Only the
 * conversions the ad accounts optimise for are mapped; everything else stays
 * GA-only. TikTok's names are its long-standing standard events
 * (CompletePayment / SubmitForm), which its newer Purchase / Lead also accept.
 */
const PIXEL_EVENTS: Record<string, { meta: string; tiktok: string }> = {
  sign_up: { meta: "CompleteRegistration", tiktok: "CompleteRegistration" },
  generate_lead: { meta: "Lead", tiktok: "SubmitForm" },
  begin_checkout: { meta: "InitiateCheckout", tiktok: "InitiateCheckout" },
  purchase: { meta: "Purchase", tiktok: "CompletePayment" },
};

/** The value/currency pair both pixels understand, when the GA event has one. */
function pixelParams(name: string, params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (typeof params.value === "number") out.value = params.value;
  if (typeof params.currency === "string") out.currency = params.currency;
  if (name === "sign_up" && typeof params.role === "string") out.content_name = params.role;
  if (name === "begin_checkout" && typeof params.checkout_type === "string") {
    out.content_type = "product";
    out.content_name = params.checkout_type;
  }
  return out;
}

function trackPixels(name: string, params: Record<string, unknown>): void {
  const mapped = PIXEL_EVENTS[name];
  if (!mapped || !hasConsent("marketing")) return;
  const w = window as unknown as { fbq?: Fbq; ttq?: Ttq };
  const payload = pixelParams(name, params);
  try {
    if (typeof w.fbq === "function") w.fbq("track", mapped.meta, payload);
  } catch {
    // Advertising must never interrupt the user either.
  }
  try {
    if (typeof w.ttq?.track === "function") w.ttq.track(mapped.tiktok, payload);
  } catch {
    // Ignore.
  }
}

export function trackEvent(name: string, params: Record<string, unknown> = {}): void {
  if (typeof window === "undefined") return;
  trackPixels(name, params);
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

/**
 * Heali for Business funnel — client notes 2026-10-19 ask for a separate
 * measurement of each step. Custom names rather than GA's generic sign_up /
 * purchase, so each can be marked as its own conversion in GA without
 * filtering on parameters. /admin/b2b-analytics counts the same five steps
 * from the database.
 */
export const B2B_EVENTS = {
  orgRegistered: "b2b_org_registered",
  paymentCompleted: "b2b_payment_completed",
  benefitCreated: "b2b_benefit_created",
  benefitAssigned: "b2b_benefit_assigned",
  meetingRequested: "b2b_meeting_requested",
} as const;
