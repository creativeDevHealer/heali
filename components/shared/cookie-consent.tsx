"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

const STORAGE_KEY = "heali_cookie_notice";
/** A year: long enough that a returning visitor is not asked again. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * The choice lives in a cookie first and localStorage second.
 *
 * QA, 2026-09-28: the bar came back on every navigation. localStorage alone is
 * not enough — a browser that blocks it (private mode, strict tracking
 * settings, an embedded webview) throws on write, so the acknowledgement was
 * never remembered and the bar reappeared on the next mount.
 */
function readChoice(): string | null {
  if (typeof document === "undefined") return null;
  const fromCookie = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${STORAGE_KEY}=`));
  if (fromCookie) return decodeURIComponent(fromCookie.slice(STORAGE_KEY.length + 1));
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeChoice(choice: "accepted" | "declined") {
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${STORAGE_KEY}=${choice}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax${secure}`;
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // The cookie above is the one that matters; this is only a fallback.
  }
  // The storage event never fires in the tab that wrote it, so tell this one.
  window.dispatchEvent(new Event(CHOICE_EVENT));
}

const CHOICE_EVENT = "heali:cookie-choice";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHOICE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHOICE_EVENT, onChange);
  };
}

/**
 * The cookie notice (client request, 2026-09-16): visitors are told the site
 * uses cookies to understand how it is used, with a link to the privacy
 * policy, and choose whether to allow the analytics ones.
 *
 * A bar at the bottom rather than a blocking dialog: it never traps keyboard
 * focus or hides the page, which a screen-reader user would have to fight.
 * The choice stays in this browser — nothing is sent anywhere.
 */
export function CookieConsent() {
  const t = useTranslations("legal.cookies");
  // The server can't know what this browser stored; it renders nothing, and
  // the first client render decides — so the bar never flashes at someone who
  // has already answered.
  const choice = useSyncExternalStore(subscribe, readChoice, () => "accepted");

  const decide = (next: "accepted" | "declined") => {
    writeChoice(next);
    // Google Consent Mode (components/analytics/google-analytics.tsx) starts
    // with ads storage denied; this records what the visitor chose.
    const gtag = (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag;
    if (typeof gtag === "function") {
      gtag("consent", "update", {
        analytics_storage: next === "accepted" ? "granted" : "denied",
      });
    }
  };

  if (choice) return null;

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
        <div className="flex shrink-0 gap-2">
          <Button onClick={() => decide("accepted")}>{t("accept")}</Button>
          <Button variant="outline" onClick={() => decide("declined")}>
            {t("decline")}
          </Button>
        </div>
      </div>
    </div>
  );
}
