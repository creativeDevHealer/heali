"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import Script from "next/script";
import { parseConsent, readConsentRaw, subscribeToConsent } from "@/lib/analytics/consent";

/**
 * Meta Pixel and TikTok Pixel — Privacy Policy §15.2 / §15.4.
 *
 * Neither script is requested until the visitor has granted marketing consent
 * in the cookie banner; before that, and after a decline, nothing from Meta or
 * TikTok loads at all. Each pixel is also gated on its own env var
 * (NEXT_PUBLIC_META_PIXEL_ID, NEXT_PUBLIC_TIKTOK_PIXEL_ID), so an environment
 * without IDs renders nothing.
 *
 * Conversion events are sent from lib/analytics/events.ts next to the matching
 * GA event, so every call site stays a single trackEvent().
 *
 * A pixel cannot be unloaded once it has run, so withdrawing consent mid-visit
 * tells both SDKs to stop (Meta's `consent revoke`, TikTok's `revokeConsent`)
 * and trackEvent stops calling them; the scripts are simply not loaded on the
 * next page load.
 */

// Only digits / letters and digits — the IDs are interpolated into inline
// script, so anything else is refused rather than escaped.
const META_PIXEL_ID = /^\d{5,20}$/.test(process.env.NEXT_PUBLIC_META_PIXEL_ID ?? "")
  ? process.env.NEXT_PUBLIC_META_PIXEL_ID!
  : null;
const TIKTOK_PIXEL_ID = /^[A-Z0-9]{5,30}$/i.test(process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ID ?? "")
  ? process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ID!
  : null;

type PixelWindow = Window & {
  fbq?: (...args: unknown[]) => void;
  ttq?: {
    page?: () => void;
    revokeConsent?: () => void;
    grantConsent?: () => void;
  };
};

export function MarketingPixels() {
  // The server can't read this browser's choice; it renders nothing, and the
  // first client render decides.
  const raw = useSyncExternalStore(subscribeToConsent, readConsentRaw, () => null);
  const marketing = parseConsent(raw)?.marketing === true;
  const pathname = usePathname();
  const firstPath = useRef<string | null>(null);

  // Withdrawn (or re-granted) mid-visit: tell SDKs that are already running.
  useEffect(() => {
    const w = window as PixelWindow;
    if (typeof w.fbq === "function") w.fbq("consent", marketing ? "grant" : "revoke");
    if (marketing) w.ttq?.grantConsent?.();
    else w.ttq?.revokeConsent?.();
  }, [marketing]);

  // Meta's pixel follows pushState navigations on its own; TikTok's does not,
  // so each client-side navigation after the first is reported to it here.
  useEffect(() => {
    if (!marketing || !TIKTOK_PIXEL_ID) return;
    if (firstPath.current === null) {
      firstPath.current = pathname;
      return;
    }
    if (firstPath.current === pathname) return;
    firstPath.current = pathname;
    (window as PixelWindow).ttq?.page?.();
  }, [marketing, pathname]);

  if (!marketing) return null;

  return (
    <>
      {META_PIXEL_ID && (
        <Script id="meta-pixel" strategy="afterInteractive">
          {`
            !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
            n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
            n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
            t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
            document,'script','https://connect.facebook.net/en_US/fbevents.js');
            fbq('init', '${META_PIXEL_ID}');
            fbq('track', 'PageView');
          `}
        </Script>
      )}
      {TIKTOK_PIXEL_ID && (
        <Script id="tiktok-pixel" strategy="afterInteractive">
          {`
            !function (w, d, t) {
              w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e},ttq.load=function(e,n){var r="https://analytics.tiktok.com/i18n/pixel/events.js",o=n&&n.partner;ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=r,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};n=document.createElement("script");n.type="text/javascript",n.async=!0,n.src=r+"?sdkid="+e+"&lib="+t;e=document.getElementsByTagName("script")[0];e.parentNode.insertBefore(n,e)};
              ttq.load('${TIKTOK_PIXEL_ID}');
              ttq.page();
            }(window, document, 'ttq');
          `}
        </Script>
      )}
    </>
  );
}
