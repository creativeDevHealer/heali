"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

const STORAGE_KEY = "heali_cookie_notice";

/** Another tab acknowledging the notice closes it here too. */
function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function readAcknowledged(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    // Storage blocked (private mode, strict settings): show the notice, and
    // the acknowledgement simply isn't remembered.
    return false;
  }
}

/**
 * The cookie notice (client request, 2026-09-16): visitors are told the site
 * uses cookies to understand how it is used, with a link to the privacy
 * policy, and acknowledge it once.
 *
 * A bar at the bottom rather than a blocking dialog: it never traps keyboard
 * focus or hides the page, which a screen-reader user would have to fight.
 * The choice is remembered in this browser only — nothing is sent anywhere.
 */
export function CookieConsent() {
  const t = useTranslations("legal.cookies");
  // The server can't know what this browser stored; it renders nothing, and
  // the first client render decides — so the bar never flashes at someone who
  // has already acknowledged it.
  const acknowledged = useSyncExternalStore(subscribe, readAcknowledged, () => true);
  const [dismissed, setDismissed] = useState(false);

  const accept = () => {
    try {
      localStorage.setItem(STORAGE_KEY, new Date().toISOString());
    } catch {
      // Nothing to remember it with — hiding it for this visit is still right.
    }
    // Google Consent Mode already defaults analytics on and ads off (see
    // components/analytics/google-analytics.tsx); this records the choice.
    const gtag = (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag;
    if (typeof gtag === "function") {
      gtag("consent", "update", { analytics_storage: "granted" });
    }
    setDismissed(true);
  };

  if (acknowledged || dismissed) return null;

  return (
    <div
      role="region"
      aria-label={t("ariaLabel")}
      className="fixed inset-x-0 bottom-0 z-[60] border-t border-border bg-white/95 p-4 shadow-[0_-4px_16px_rgba(0,0,0,0.08)] backdrop-blur"
    >
      <div className="mx-auto flex max-w-[1100px] flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[14px] leading-6 text-foreground">
          {t("message")}{" "}
          <Link href="/privacy" className="text-primary underline">
            {t("privacyLink")}
          </Link>
        </p>
        <Button onClick={accept} className="shrink-0">
          {t("accept")}
        </Button>
      </div>
    </div>
  );
}
