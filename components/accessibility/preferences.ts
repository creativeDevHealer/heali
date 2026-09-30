/**
 * Accessibility-menu preferences — the adjustments the accessibility statement
 * (16.09.2026) promises: text size, letter/word/line spacing, high / inverted
 * contrast and grayscale, a readable font, highlighted links, a reading guide,
 * a bigger cursor and stopping motion.
 *
 * Each one is a class on <html> (plus a CSS variable for the text size); the
 * rules live in ./accessibility.css. Stored per visitor in localStorage — this
 * is a display preference, nothing is sent anywhere.
 *
 * No directive on purpose: the root layout (a Server Component) inlines
 * A11Y_INIT_SCRIPT so a returning visitor's settings are on <html> before the
 * first paint, instead of the page flashing at default size and colours until
 * the menu mounts.
 */

export const A11Y_STORAGE_KEY = "heali:a11y";
/** Fired on window when this tab changes the preferences. */
const A11Y_EVENT = "heali:a11y-change";

export type A11yContrast = "none" | "high" | "inverted" | "grayscale";

export interface A11yPrefs {
  /** 1 = 100%. */
  fontScale: number;
  letterSpacing: boolean;
  wordSpacing: boolean;
  lineHeight: boolean;
  /** One colour mode at a time — they'd fight over the same filter otherwise. */
  contrast: A11yContrast;
  readableFont: boolean;
  highlightLinks: boolean;
  readingGuide: boolean;
  bigCursor: boolean;
  stopMotion: boolean;
}

export const DEFAULT_A11Y_PREFS: A11yPrefs = {
  fontScale: 1,
  letterSpacing: false,
  wordSpacing: false,
  lineHeight: false,
  contrast: "none",
  readableFont: false,
  highlightLinks: false,
  readingGuide: false,
  bigCursor: false,
  stopMotion: false,
};

export const MIN_FONT_SCALE = 0.9;
export const MAX_FONT_SCALE = 1.6;
export const FONT_SCALE_STEP = 0.1;

/**
 * Put the preferences on <html>.
 *
 * Deliberately self-contained — no imports, no module-level references, no
 * syntax that compiles to a helper call — because it is also serialised with
 * toString() into the inline init script, where it has to run on its own.
 */
export function applyA11yPrefs(prefs: Partial<A11yPrefs> | null): void {
  const root = document.documentElement;
  const p = prefs || {};
  const flags: Record<string, boolean> = {
    "a11y-letter-spacing": p.letterSpacing === true,
    "a11y-word-spacing": p.wordSpacing === true,
    "a11y-line-height": p.lineHeight === true,
    "a11y-contrast-high": p.contrast === "high",
    "a11y-contrast-inverted": p.contrast === "inverted",
    "a11y-grayscale": p.contrast === "grayscale",
    "a11y-readable-font": p.readableFont === true,
    "a11y-highlight-links": p.highlightLinks === true,
    "a11y-big-cursor": p.bigCursor === true,
    "a11y-stop-motion": p.stopMotion === true,
  };
  for (const name in flags) {
    if (flags[name]) root.classList.add(name);
    else root.classList.remove(name);
  }
  const scale = typeof p.fontScale === "number" && p.fontScale >= 0.5 && p.fontScale <= 3 ? p.fontScale : 1;
  if (scale !== 1) {
    root.classList.add("a11y-scaled");
    root.style.setProperty("--a11y-scale", String(scale));
  } else {
    root.classList.remove("a11y-scaled");
    root.style.removeProperty("--a11y-scale");
  }
}

/** Runs before the first paint; a broken or blocked storage just means defaults. */
export const A11Y_INIT_SCRIPT = `(function(){try{var raw=localStorage.getItem(${JSON.stringify(
  A11Y_STORAGE_KEY
)});if(!raw)return;(${applyA11yPrefs.toString()})(JSON.parse(raw));}catch(e){}})();`;

// ── Client-side store ────────────────────────────────────────────────────────
// A tiny external store so the menu reads preferences with
// useSyncExternalStore: no effect-driven state sync, and other tabs follow via
// the storage event.

/** undefined until first read; null when nothing is stored. */
let memoryRaw: string | null | undefined;

export function parseA11yPrefs(raw: string | null): A11yPrefs {
  if (!raw) return DEFAULT_A11Y_PREFS;
  try {
    const parsed = JSON.parse(raw) as Partial<A11yPrefs>;
    return { ...DEFAULT_A11Y_PREFS, ...parsed };
  } catch {
    return DEFAULT_A11Y_PREFS;
  }
}

export function readA11yRaw(): string | null {
  if (memoryRaw !== undefined) return memoryRaw;
  try {
    memoryRaw = localStorage.getItem(A11Y_STORAGE_KEY);
  } catch {
    memoryRaw = null;
  }
  return memoryRaw;
}

export function subscribeToA11y(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== A11Y_STORAGE_KEY) return;
    memoryRaw = event.newValue;
    applyA11yPrefs(parseA11yPrefs(event.newValue));
    onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(A11Y_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(A11Y_EVENT, onChange);
  };
}

/** Save, apply and notify. `null` resets to the defaults. */
export function writeA11yPrefs(prefs: A11yPrefs | null): void {
  const raw = prefs ? JSON.stringify(prefs) : null;
  memoryRaw = raw;
  try {
    if (raw) localStorage.setItem(A11Y_STORAGE_KEY, raw);
    else localStorage.removeItem(A11Y_STORAGE_KEY);
  } catch {
    // Blocked storage: the settings still apply for the rest of this visit.
  }
  applyA11yPrefs(prefs);
  window.dispatchEvent(new Event(A11Y_EVENT));
}
