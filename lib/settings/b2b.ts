import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Locale } from "@/i18n/request";
import { DEFAULT_CREDIT_PRICE } from "@/lib/business/credits";

/**
 * Admin-editable B2B configuration — notes #94, #95, #96, #99.
 *
 * Everything here used to be a hard-coded constant, which is exactly what the
 * spec asks to remove: "any change that used to require a developer is handled
 * directly by the Heali team". Values live in `platform_settings` as JSON, and
 * every read falls back to the shipped default, so a missing row degrades to
 * today's behaviour instead of an empty screen.
 *
 * Every piece of admin-written copy here carries an optional English twin. Like
 * the taxonomy names in `lib/taxonomy/localised.ts` this is DATA, not UI copy —
 * admin invents a new package or event type whenever they like, so next-intl
 * cannot hold it: a row added next week would have no message key. The English
 * fields are optional and everything falls back to the Hebrew, so an entry
 * nobody has translated renders exactly as it does today.
 */

export interface GiftPackageSetting {
  key: string;
  label: string;
  description: string;
  /** Optional English twins; empty or absent means "show the Hebrew". */
  labelEn?: string | null;
  descriptionEn?: string | null;
  /** #94 — shown on the landing card and in the wizard; 0 means unspecified. */
  sessions: number;
  pricePerSession: number;
}

export interface EventTypeSetting {
  key: string;
  label: string;
  labelEn?: string | null;
  /** Which employee date drives it — the only two the roster stores. */
  field: "date_of_birth" | "start_date";
}

export interface LandingCardSetting {
  key: string;
  title: string;
  body: string;
  titleEn?: string | null;
  bodyEn?: string | null;
  /** The bold line under the plan name (client notes 2026-10-19). Optional. */
  tagline?: string | null;
  taglineEn?: string | null;
}

// #99 — the slot list and its row type live in a client-safe module so the
// admin form can import them without pulling this server-only file into the
// browser bundle. Re-exported here so server callers have one import site.
export { LANDING_COPY_SLOTS, type LandingCopySetting } from "./landing-copy-slots";
import type { LandingCopySetting } from "./landing-copy-slots";

export interface B2bSettings {
  giftPackages: GiftPackageSetting[];
  eventTypes: EventTypeSetting[];
  minGiftAmount: number;
  minRetainerAmount: number;
  amountPresets: number[];
  /** Client notes 2026-10-20 — one credit, VAT included (lib/business/credits.ts). */
  creditPrice: number;
  landingCards: LandingCardSetting[];
  landingCopy: LandingCopySetting[];
}

export const B2B_DEFAULTS: B2bSettings = {
  giftPackages: [
    {
      key: "all",
      label: "כל הטיפולים",
      description: "קרדיט פתוח — העובד בוחר כל טיפול בפלטפורמה.",
      labelEn: "All treatments",
      descriptionEn: "Open credit — the employee picks any treatment on the platform.",
      sessions: 0,
      pricePerSession: 0,
    },
    {
      key: "birth",
      label: "חבילת לידה",
      description: "טיפולים המותאמים לתקופה שלפני ואחרי הלידה.",
      labelEn: "Birth package",
      descriptionEn: "Treatments suited to the period before and after giving birth.",
      sessions: 0,
      pricePerSession: 0,
    },
    {
      key: "reserve",
      label: "חבילת מילואים",
      description: "טיפולים לשחרור מתח והתאוששות אחרי שירות.",
      labelEn: "Reserve duty package",
      descriptionEn: "Treatments for releasing tension and recovering after service.",
      sessions: 0,
      pricePerSession: 0,
    },
    {
      key: "couples",
      label: "חבילת זוגיות",
      description: "טיפולים זוגיים ותהליכים משותפים.",
      labelEn: "Couples package",
      descriptionEn: "Couples treatments and shared processes.",
      sessions: 0,
      pricePerSession: 0,
    },
  ],
  eventTypes: [
    { key: "birthday", label: "יום הולדת", labelEn: "Birthday", field: "date_of_birth" },
    {
      key: "anniversary",
      label: "יום שנה בחברה",
      labelEn: "Work anniversary",
      field: "start_date",
    },
  ],
  // Client notes 2026-10-20 — benefits are bought in whole ₪250 credits, so
  // the smallest gift is one credit.
  minGiftAmount: 250,
  // Client notes, 2026-09-17.
  minRetainerAmount: 250,
  amountPresets: [250, 500, 750],
  creditPrice: DEFAULT_CREDIT_PRICE,
  // Client notes 2026-10-19 — the two plans are marketed as Heali Monthly and
  // Heali Gifts, monthly first. The names stay English in both languages.
  landingCards: [
    {
      key: "retainer",
      title: "Heali Monthly",
      tagline: "הטבה חודשית שהעובדים באמת יכולים להשתמש בה.",
      body: "מגדירים תקציב חודשי לעובדים, משלמים מראש, וההטבות מתחדשות מדי חודש בהתאם למסלול שנבחר.",
      titleEn: "Heali Monthly",
      taglineEn: "A monthly benefit employees can actually use.",
      bodyEn:
        "Set a monthly budget for your employees, pay upfront, and the benefits renew every month according to the plan you chose.",
    },
    {
      key: "one-time",
      title: "Heali Gifts",
      tagline: "מתנה אישית. חוויה משמעותית.",
      body: "מעניקים לעובדים הטבת Heali חד-פעמית לימי הולדת, חגים, אירועים מיוחדים והוקרה.",
      titleEn: "Heali Gifts",
      taglineEn: "A personal gift. A meaningful experience.",
      bodyEn:
        "Give employees a one-off Heali benefit for birthdays, holidays, special occasions and recognition.",
    },
  ],
  // No overrides by default: the message files are the shipped copy.
  landingCopy: [],
};

/** Pick the English twin only when English is asked for and one was written. */
function pick(hebrew: string, english: string | null | undefined, locale: Locale): string {
  return locale === "en" && english ? english : hebrew;
}

/** A gift package's copy in the viewer's language — #94. */
export function localisedGiftPackage(
  row: GiftPackageSetting,
  locale: Locale
): { label: string; description: string } {
  return {
    label: pick(row.label, row.labelEn, locale),
    description: pick(row.description, row.descriptionEn, locale),
  };
}

/**
 * An event type's label in the reader's language — #95.
 *
 * The reader is not always a page viewer: the HR reminder email resolves the
 * recipient's own stored language, and the label lands inside that subject.
 */
export function localisedEventLabel(row: EventTypeSetting, locale: Locale): string {
  return pick(row.label, row.labelEn, locale);
}

/** A business landing card's copy in the viewer's language — #99. */
export function localisedLandingCard(
  row: LandingCardSetting,
  locale: Locale
): { title: string; body: string; tagline: string } {
  return {
    title: pick(row.title, row.titleEn, locale),
    body: pick(row.body, row.bodyEn, locale),
    tagline: pick(row.tagline ?? "", row.taglineEn, locale),
  };
}

const KEYS = {
  giftPackages: "b2b_gift_packages",
  eventTypes: "b2b_event_types",
  minGiftAmount: "b2b_min_gift_amount",
  minRetainerAmount: "b2b_min_retainer_amount",
  amountPresets: "b2b_amount_presets",
  creditPrice: "b2b_credit_price",
  landingCards: "b2b_landing_cards",
  landingCopy: "b2b_landing_copy",
} as const;

/** Reads all six rows in one query; missing keys fall back to the defaults. */
export async function fetchB2bSettings(): Promise<B2bSettings> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("platform_settings")
    .select("key, value")
    .in("key", Object.values(KEYS));

  const stored = new Map((data ?? []).map((r) => [r.key as string, r.value]));

  const read = <K extends keyof B2bSettings>(field: K): B2bSettings[K] => {
    const value = stored.get(KEYS[field]);
    if (value === undefined || value === null) return B2B_DEFAULTS[field];
    // An admin can empty a list; that is a real state, not a missing row.
    return value as B2bSettings[K];
  };

  return {
    giftPackages: read("giftPackages"),
    eventTypes: read("eventTypes"),
    minGiftAmount: Number(read("minGiftAmount")) || B2B_DEFAULTS.minGiftAmount,
    minRetainerAmount: Number(read("minRetainerAmount")) || B2B_DEFAULTS.minRetainerAmount,
    amountPresets: read("amountPresets"),
    creditPrice: Number(read("creditPrice")) || B2B_DEFAULTS.creditPrice,
    landingCards: read("landingCards"),
    landingCopy: read("landingCopy"),
  };
}

/**
 * Resolve landing copy with admin overrides on top of the message files — #99.
 *
 * Returns a lookup taking the slot key and the i18n-resolved default. A slot
 * that admin never touched, or blanked, yields the default — so clearing a
 * field in admin restores the shipped copy rather than emptying the page.
 */
export function landingCopyResolver(
  rows: LandingCopySetting[],
  locale: Locale
): (slotKey: string, fallback: string) => string {
  const bySlot = new Map(rows.map((r) => [r.key, r]));
  return (slotKey, fallback) => {
    const row = bySlot.get(slotKey);
    if (!row) return fallback;
    const chosen = pick(row.value, row.valueEn, locale);
    return chosen.trim() ? chosen : fallback;
  };
}

/** Writes one setting. Callers are responsible for checking admin rights. */
export async function writeB2bSetting<K extends keyof B2bSettings>(
  field: K,
  value: B2bSettings[K]
): Promise<void> {
  const admin = createAdminClient();
  await admin
    .from("platform_settings")
    .upsert(
      { key: KEYS[field], value, updated_at: new Date().toISOString() },
      { onConflict: "key" }
    );
}
