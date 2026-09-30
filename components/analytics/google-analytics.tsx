import Script from "next/script";
import { CONSENT_COOKIE, CONSENT_VERSION } from "@/lib/analytics/consent";

/**
 * Google Analytics 4 with Consent Mode v2.
 *
 * Everything starts denied — analytics included — until the visitor accepts it
 * in the cookie banner (Privacy Policy §15.2). The stored choice is read here,
 * in the same inline script and before `config`, so a returning visitor who
 * already accepted is measured from their first page view instead of waiting
 * for the banner component to mount. The banner then sends `consent update`
 * whenever the choice changes (lib/analytics/consent.ts).
 *
 * Marketing consent also grants Google's three ad signals.
 *
 * Reads NEXT_PUBLIC_GA_ID at build time. Renders nothing if unset, so
 * preview/local environments without GA stay clean.
 */
export function GoogleAnalytics() {
  const gaId = process.env.NEXT_PUBLIC_GA_ID;
  if (!gaId) return null;

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`}
        strategy="afterInteractive"
      />
      <Script id="ga4-init" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('consent', 'default', {
            ad_storage: 'denied',
            ad_user_data: 'denied',
            ad_personalization: 'denied',
            analytics_storage: 'denied',
            wait_for_update: 500
          });
          (function () {
            var raw = null;
            var match = document.cookie.match(/(?:^|; )${CONSENT_COOKIE}=([^;]*)/);
            if (match) raw = decodeURIComponent(match[1]);
            if (!raw) { try { raw = localStorage.getItem('${CONSENT_COOKIE}'); } catch (e) {} }
            if (!raw || raw.indexOf('v=${CONSENT_VERSION}&') !== 0) return;
            var ads = /(?:^|&)m=1(?:&|$)/.test(raw) ? 'granted' : 'denied';
            gtag('consent', 'update', {
              analytics_storage: /(?:^|&)a=1(?:&|$)/.test(raw) ? 'granted' : 'denied',
              ad_storage: ads,
              ad_user_data: ads,
              ad_personalization: ads
            });
          })();
          gtag('js', new Date());
          gtag('config', '${gaId}', { anonymize_ip: true });
        `}
      </Script>
    </>
  );
}
