"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  OPEN_PREFERENCES_EVENT,
  openCookiePreferences,
  readConsent,
  readConsentRaw,
  subscribeToConsent,
  writeConsent,
  type ConsentChoice,
} from "@/lib/analytics/consent";

/** Any non-null value: the server renders the bar hidden. */
const SERVER_SNAPSHOT = "ssr";

/**
 * The cookie banner — client request 2026-09-16, Privacy Policy §15.
 *
 * Accept all / decline / manage preferences, with two optional categories
 * (analytics, marketing) next to the essential cookies that are always on.
 * The choice is stored and honoured on every load: GA reads it in its own
 * init script, the pixels only load once marketing is granted, and the bar
 * stays away until the visitor reopens it through openCookiePreferences().
 *
 * A bar at the bottom rather than a blocking dialog: it never traps keyboard
 * focus or hides the page, which a screen-reader user would have to fight.
 */
export function CookieConsent() {
  const t = useTranslations("legal.cookies");
  const tPlus = useTranslations("sitePlus.cookies");
  // The server can't know what this browser stored; it renders nothing, and
  // the first client render decides — so the bar never flashes at someone who
  // has already answered.
  const stored = useSyncExternalStore(subscribeToConsent, readConsentRaw, () => SERVER_SNAPSHOT);
  const [reopened, setReopened] = useState(false);
  const [showPreferences, setShowPreferences] = useState(false);
  const [draft, setDraft] = useState<ConsentChoice>({ analytics: false, marketing: false });
  const regionRef = useRef<HTMLDivElement>(null);

  // A "cookie settings" link anywhere on the site reopens the bar on its
  // preferences, showing what is stored now.
  useEffect(() => {
    const open = () => {
      setDraft(readConsent() ?? { analytics: false, marketing: false });
      setShowPreferences(true);
      setReopened(true);
    };
    window.addEventListener(OPEN_PREFERENCES_EVENT, open);
    return () => window.removeEventListener(OPEN_PREFERENCES_EVENT, open);
  }, []);

  // Reopened on request: move focus to the bar so a keyboard user lands on it.
  useEffect(() => {
    if (reopened) regionRef.current?.focus();
  }, [reopened]);

  const decide = (choice: ConsentChoice) => {
    writeConsent(choice);
    setReopened(false);
    setShowPreferences(false);
  };

  const openPreferences = () => {
    setDraft(readConsent() ?? { analytics: false, marketing: false });
    setShowPreferences(true);
  };

  if (stored && !reopened) return null;

  return (
    <div
      ref={regionRef}
      role="region"
      aria-label={t("ariaLabel")}
      tabIndex={-1}
      className="fixed inset-x-0 bottom-0 z-[60] max-h-[85dvh] overflow-y-auto border-t border-border bg-white/95 p-3 shadow-[0_-4px_16px_rgba(0,0,0,0.08)] backdrop-blur focus:outline-none sm:p-4"
    >
      <div className="mx-auto flex max-w-[1100px] flex-col gap-2 sm:gap-3">
        <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <p className="text-[13px] leading-5 text-foreground sm:text-[14px] sm:leading-6">
            {tPlus("message")}{" "}
            <Link href="/privacy" className="text-primary underline">
              {t("privacyLink")}
            </Link>
          </p>
          <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
            <Button onClick={() => decide({ analytics: true, marketing: true })}>
              {tPlus("acceptAll")}
            </Button>
            <Button variant="outline" onClick={() => decide({ analytics: false, marketing: false })}>
              {tPlus("decline")}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={showPreferences ? () => setShowPreferences(false) : openPreferences}
              aria-expanded={showPreferences}
              aria-controls="cookie-preferences"
              aria-label={tPlus("manage")}
              title={tPlus("manage")}
              className="shrink-0 sm:w-auto sm:px-3"
            >
              <SlidersHorizontal className="size-4" aria-hidden />
              <span className="hidden sm:inline">{tPlus("manage")}</span>
            </Button>
          </div>
        </div>

        {showPreferences && (
          <fieldset
            id="cookie-preferences"
            className="flex flex-col gap-3 rounded-[12px] border border-border bg-white p-4"
          >
            <legend className="px-1 text-[15px] font-semibold text-foreground">
              {tPlus("preferencesTitle")}
            </legend>

            <label className="flex items-start gap-3">
              <input type="checkbox" checked disabled className="mt-1 size-4 accent-primary" />
              <span className="flex flex-col">
                <span className="text-[14px] font-medium text-foreground">{tPlus("essentialLabel")}</span>
                <span className="text-[13px] text-muted-foreground">{tPlus("essentialDescription")}</span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={draft.analytics}
                onChange={(e) => setDraft((d) => ({ ...d, analytics: e.target.checked }))}
                className="mt-1 size-4 accent-primary"
              />
              <span className="flex flex-col">
                <span className="text-[14px] font-medium text-foreground">{tPlus("analyticsLabel")}</span>
                <span className="text-[13px] text-muted-foreground">{tPlus("analyticsDescription")}</span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={draft.marketing}
                onChange={(e) => setDraft((d) => ({ ...d, marketing: e.target.checked }))}
                className="mt-1 size-4 accent-primary"
              />
              <span className="flex flex-col">
                <span className="text-[14px] font-medium text-foreground">{tPlus("marketingLabel")}</span>
                <span className="text-[13px] text-muted-foreground">{tPlus("marketingDescription")}</span>
              </span>
            </label>

            <div className="flex justify-end">
              <Button onClick={() => decide(draft)}>{tPlus("savePreferences")}</Button>
            </div>
          </fieldset>
        )}
      </div>
    </div>
  );
}

/**
 * "Cookie settings" — reopens the banner on its preferences (Privacy Policy
 * §15.3: the visitor can change their choice). Meant for the site footer.
 */
export function CookieSettingsButton({ className }: { className?: string }) {
  const tPlus = useTranslations("sitePlus.cookies");
  return (
    <button type="button" onClick={openCookiePreferences} className={className}>
      {tPlus("settingsLink")}
    </button>
  );
}
