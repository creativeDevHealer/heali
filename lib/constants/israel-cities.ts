import { OFFICIAL_LOCALITIES } from "./israel-localities";

/**
 * Israeli cities and localities — the fixed list every city field picks from
 * (client request, 2026-09: "must pick a city from a fixed list — prevents
 * typos and correctly matches patients to therapists").
 *
 * Client notes 2026-10-04: the list was ~170 cities and people couldn't find
 * their own locality. It is now every locality in the official register
 * (lib/constants/israel-localities.ts, generated from data.gov.il), merged with
 * the original list.
 *
 * Shared by the patient and therapist registration forms, the pre-payment
 * gate and the "near me" picker, and checked again on the server, so a city
 * is always stored under exactly one spelling.
 *
 * The original list comes first and keeps its exact spellings: existing
 * profiles store those strings, and its big cities are what an empty or
 * short query should surface first. Where the official register spells one of
 * them differently ("תל אביב - יפו" for "תל אביב"), CITY_ALIASES maps the
 * official spelling onto the stored one, so both resolve to the same city.
 */
const ORIGINAL_CITIES: readonly string[] = [
  // ── Original list (spellings are stored data — do not change) ──
  "תל אביב", "ירושלים", "חיפה", "ראשון לציון", "פתח תקווה", "אשדוד", "נתניה",
  "באר שבע", "בני ברק", "חולון", "רמת גן", "אשקלון", "רחובות", "בת ים", "הרצליה",
  "כפר סבא", "מודיעין", "רעננה", "הוד השרון", "רמלה", "לוד", "נצרת", "עפולה",
  "נהריה", "עכו", "קריית אתא", "קריית גת", "קריית מוצקין", "קריית ים", "קריית ביאליק",
  "אילת", "טבריה", "צפת", "כרמיאל", "עראבה", "אום אל-פחם", "סח׳נין", "טירה",
  "טייבה", "קלנסוה", "באקה אל-גרביה", "רהט", "דימונה", "ערד", "יקנעם", "מגדל העמק",
  "אור יהודה", "גבעתיים", "נשר", "טירת כרמל", "יבנה", "אור עקיבא", "קיסריה",
  "גבעת שמואל", "פרדס חנה-כרכור", "זכרון יעקב", "בנימינה", "חדרה", "שדרות",
  "קריית שמונה", "מעלות-תרשיחא", "מעלה אדומים", "ביתר עילית", "אלעד", "גבעת זאב",
  "בית שמש", "ראש העין", "שוהם", "גני תקווה", "קדימה-צורן", "כפר יונה",
  "נס ציונה", "גדרה", "קריית מלאכי", "עתלית", "פוריידיס",

  // ── Centre and Sharon ──
  "רמת השרון", "קריית אונו", "יהוד-מונוסון", "אזור", "סביון", "כפר שמריהו",
  "אבן יהודה", "תל מונד", "פרדסיה", "צור יגאל", "כוכב יאיר", "אליכין", "חריש",
  "כפר קאסם", "כפר ברא", "ג׳לג׳וליה", "כפר קרע", "ערערה", "זמר",
  "באר יעקב", "מזכרת בתיה", "קריית עקרון", "גן יבנה", "בני עי״ש", "בית דגן",

  // ── Jerusalem area, Judea and Samaria ──
  "מבשרת ציון", "צור הדסה", "אבו גוש", "קריית יערים", "מודיעין עילית",
  "אלפי מנשה", "אורנית", "אריאל", "קרני שומרון", "עמנואל", "קדומים", "אלקנה",
  "בית אל", "מעלה אפרים", "אפרת", "קריית ארבע",

  // ── North ──
  "נוף הגליל", "קריית טבעון", "רמת ישי", "כפר ורדים", "שלומי", "בית שאן",
  "קצרין", "ראש פינה", "מטולה", "יסוד המעלה", "חצור הגלילית", "כפר תבור",
  "יבנאל", "מגדל", "דלית אל-כרמל", "עספיא", "שפרעם", "טמרה", "כפר כנא",
  "יפיע", "ריינה", "מע׳אר", "ג׳דיידה-מכר", "כפר יאסיף", "אבו סנאן", "ירכא",
  "אעבלין", "כאבול", "טורעאן", "דבוריה", "עין מאהל", "כפר מנדא", "ג׳ת",

  // ── South ──
  "נתיבות", "אופקים", "ירוחם", "מצפה רמון", "עומר", "להבים", "מיתר",
  "כסיפה", "חורה", "לקיה", "תל שבע", "ערערה-בנגב", "שגב-שלום",
];

/**
 * Another spelling → the list's spelling of the same place.
 *
 * Mostly the official register's name for a city the original list already
 * had under a shorter or older spelling (both sides are copied from the two
 * lists, not typed from memory). Plus "זכרון", an original-list entry that
 * duplicated "זכרון יעקב": no profile stores it, so it now resolves to the
 * full name instead of being offered twice.
 */
const CITY_ALIASES: Readonly<Record<string, string>> = {
  "תל אביב - יפו": "תל אביב",
  "מודיעין-מכבים-רעות": "מודיעין",
  "יקנעם עילית": "יקנעם",
  "בנימינה-גבעת עדה": "בנימינה",
  "כוכב יאיר-צור יגאל": "כוכב יאיר",
  "קלנסווה": "קלנסוה",
  "דאלית אל-כרמל": "דלית אל-כרמל",
  "מגאר": "מע׳אר",
  "זכרון": "זכרון יעקב",
};

/**
 * The spelling-tolerant key: apostrophe or geresh, hyphen or maqaf or space,
 * "קרית" or "קריית", and the spacing around a parenthesis all compare equal.
 */
function spellingKey(name: string): string {
  return name
    .replace(/['`’׳]/g, "׳")
    .replace(/["”״]/g, "״")
    .replace(/[-–־]/g, " ")
    .replace(/\s*\(\s*/g, " (")
    .replace(/\s*\)/g, ")")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|\s)קרית(?=\s|$)/g, "$1קריית");
}

/** spelling key of an alias → spelling key of the city it names. */
const ALIAS_KEYS = new Map(
  Object.entries(CITY_ALIASES).map(([alias, city]) => [spellingKey(alias), spellingKey(city)])
);

/**
 * A spelling-tolerant form for matching. On top of the spelling rules above,
 * an alias compares equal to its city — "תל אביב - יפו" and "תל אביב" are the
 * same key — so every comparison built on this (areas, matching, geocoding)
 * treats them as one place.
 */
export function normalizeCityName(name: string): string {
  const key = spellingKey(name);
  return ALIAS_KEYS.get(key) ?? key;
}

/** Every listed city, the original list first. Aliases are not listed — they resolve. */
export const ISRAEL_CITIES: readonly string[] = (() => {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const city of [...ORIGINAL_CITIES, ...OFFICIAL_LOCALITIES]) {
    const key = normalizeCityName(city);
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(city);
  }
  return list;
})();

const BY_NORMALIZED = new Map(ISRAEL_CITIES.map((c) => [normalizeCityName(c), c]));

/** The list's own spelling of what was typed, or null when it isn't a listed city. */
export function resolveCity(input: string): string | null {
  return BY_NORMALIZED.get(normalizeCityName(input)) ?? null;
}

/** True only for a city exactly as the list spells it — what gets stored. */
export function isKnownCity(name: string): boolean {
  return BY_NORMALIZED.get(normalizeCityName(name)) === name;
}

const ALIASES_BY_CITY = new Map<string, string[]>();
for (const [alias, city] of Object.entries(CITY_ALIASES)) {
  ALIASES_BY_CITY.set(city, [...(ALIASES_BY_CITY.get(city) ?? []), alias]);
}

/**
 * Every exact spelling a city may be stored under — the list's, its aliases,
 * and what was passed in. For exact-match database filters: profiles saved
 * before the aliases existed hold "תל אביב - יפו" as well as "תל אביב".
 */
export function citySpellings(name: string): string[] {
  const trimmed = name.trim();
  const city = resolveCity(trimmed);
  if (!city) return trimmed ? [trimmed] : [];
  return [...new Set([trimmed, city, ...(ALIASES_BY_CITY.get(city) ?? [])])];
}

/**
 * The search index, built once: every listed city under its own key, and
 * every alias under the alias's key — so typing "יפו" finds "תל אביב".
 */
const SEARCH_INDEX: readonly { key: string; city: string }[] = [
  ...ISRAEL_CITIES.map((city) => ({ key: spellingKey(city), city })),
  ...Object.entries(CITY_ALIASES).map(([alias, city]) => ({ key: spellingKey(alias), city })),
];

/**
 * Cities matching what was typed: an exact name first, then names starting
 * with it, then names with a word starting with it, then any substring — the
 * list's order within each, so big cities lead. Capped so the dropdown stays
 * scannable. One pass over a prebuilt index, cheap enough to run per keystroke.
 */
export function searchCities(query: string, limit = 8, exclude: readonly string[] = []): string[] {
  const q = spellingKey(query);
  if (!q) return [];
  const tiers: string[][] = [[], [], [], []];
  for (const { key, city } of SEARCH_INDEX) {
    const at = key.indexOf(q);
    if (at === -1) continue;
    const tier = key === q ? 0 : at === 0 ? 1 : key[at - 1] === " " ? 2 : 3;
    tiers[tier].push(city);
  }
  const results: string[] = [];
  for (const city of tiers.flat()) {
    if (results.length >= limit) break;
    if (!results.includes(city) && !exclude.includes(city)) results.push(city);
  }
  return results;
}
