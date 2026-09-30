/**
 * The visitor's cookie choice — Privacy Policy §15.2: "analytics and
 * advertising cookies of Google, Meta, TikTok and similar providers are
 * enabled according to the user's choice".
 *
 * Two optional categories on top of the essential cookies the site needs to
 * work (session, language, this choice itself):
 *   - analytics — Google Analytics (Consent Mode `analytics_storage`)
 *   - marketing — Meta Pixel, TikTok Pixel and Google's ad signals
 *
 * Both default to off until the visitor says otherwise.
 *
 * Stored as `v=1&a=1&m=0` — a cookie first, localStorage second, and memory
 * last. The memory copy is what fixes QA 2026-09-28 ("the banner doesn't
 * close"): in a browser that blocks both cookies and storage (some in-app
 * webviews, strict privacy modes) every write failed, so the choice read back
 * as "unanswered" and the banner never went away. It now closes for the rest
 * of the visit even when nothing can be persisted.
 *
 * No directive on purpose: the GA base tag (a Server Component) builds its
 * inline script from these constants, and the client components read the
 * choice at runtime through the functions below.
 */

export const CONSENT_COOKIE = "heali_consent";
/** Bumped if the categories ever change, so everyone is asked again. */
export const CONSENT_VERSION = "1";
/** The one-button notice this banner replaced. Only its "declined" is carried over. */
const LEGACY_COOKIE = "heali_cookie_notice";
/** A year: long enough that a returning visitor is not asked again. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Fired on window whenever the choice changes in this tab. */
export const CONSENT_EVENT = "heali:consent-change";
/** Fired on window to reopen the banner with the preferences expanded. */
export const OPEN_PREFERENCES_EVENT = "heali:open-cookie-preferences";

export interface ConsentChoice {
  analytics: boolean;
  marketing: boolean;
}

let memoryValue: string | null = null;

export function serializeConsent(choice: ConsentChoice): string {
  return `v=${CONSENT_VERSION}&a=${choice.analytics ? 1 : 0}&m=${choice.marketing ? 1 : 0}`;
}

export function parseConsent(raw: string | null | undefined): ConsentChoice | null {
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  if (params.get("v") !== CONSENT_VERSION) return null;
  return { analytics: params.get("a") === "1", marketing: params.get("m") === "1" };
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const row = document.cookie.split("; ").find((r) => r.startsWith(`${name}=`));
  return row ? decodeURIComponent(row.slice(name.length + 1)) : null;
}

/**
 * The stored choice, serialized — a string so it can be a
 * useSyncExternalStore snapshot (compared by value, never a fresh object).
 */
export function readConsentRaw(): string | null {
  if (typeof document === "undefined") return null;
  const fromCookie = readCookie(CONSENT_COOKIE);
  if (parseConsent(fromCookie)) return fromCookie;
  try {
    const fromStorage = localStorage.getItem(CONSENT_COOKIE);
    if (parseConsent(fromStorage)) return fromStorage;
  } catch {
    // Blocked storage — fall through to memory.
  }
  if (memoryValue) return memoryValue;
  // Someone who declined the old notice has already said no to analytics, and
  // marketing is off by default, so there is nothing new to ask them. Anyone
  // who accepted it is asked again: "accept" now also covers marketing.
  const legacy = readCookie(LEGACY_COOKIE);
  let legacyFromStorage: string | null = null;
  try {
    legacyFromStorage = localStorage.getItem(LEGACY_COOKIE);
  } catch {
    // Ignore.
  }
  if (legacy === "declined" || legacyFromStorage === "declined") {
    return serializeConsent({ analytics: false, marketing: false });
  }
  return null;
}

export function readConsent(): ConsentChoice | null {
  return parseConsent(readConsentRaw());
}

export function hasConsent(category: keyof ConsentChoice): boolean {
  return readConsent()?.[category] === true;
}

export function writeConsent(choice: ConsentChoice): void {
  const value = serializeConsent(choice);
  memoryValue = value;
  try {
    const secure = window.location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${CONSENT_COOKIE}=${encodeURIComponent(value)}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax${secure}`;
  } catch {
    // The memory copy above still closes the banner for this visit.
  }
  try {
    localStorage.setItem(CONSENT_COOKIE, value);
  } catch {
    // The cookie is the one that matters; this is only a fallback.
  }
  applyConsentToGoogle(choice);
  // The storage event never fires in the tab that wrote it, so tell this one.
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

export function subscribeToConsent(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CONSENT_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CONSENT_EVENT, onChange);
  };
}

/** Reopen the banner on its preferences panel — for a "cookie settings" link. */
export function openCookiePreferences(): void {
  window.dispatchEvent(new Event(OPEN_PREFERENCES_EVENT));
}

/**
 * Google Consent Mode v2 update. Analytics maps to `analytics_storage`;
 * marketing to the three ad signals.
 */
export function applyConsentToGoogle(choice: ConsentChoice): void {
  const gtag = (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag;
  if (typeof gtag !== "function") return;
  const ads = choice.marketing ? "granted" : "denied";
  gtag("consent", "update", {
    analytics_storage: choice.analytics ? "granted" : "denied",
    ad_storage: ads,
    ad_user_data: ads,
    ad_personalization: ads,
  });
}
