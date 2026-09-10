/**
 * Israeli cities and local councils — the fixed list every city field picks
 * from (client request, 2026-09: "must pick a city from a fixed list — prevents
 * typos and correctly matches patients to therapists").
 *
 * Shared by the patient and therapist registration forms, the pre-payment
 * gate and the "near me" picker, and checked again on the server, so a city
 * is always stored under exactly one spelling. The first block is the original
 * list, spelled exactly as before, because existing profiles already store
 * those strings.
 */
export const ISRAEL_CITIES: readonly string[] = [
  ...new Set([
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
    "נס ציונה", "גדרה", "קריית מלאכי", "עתלית", "זכרון", "פוריידיס",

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
  ]),
];

/**
 * A spelling-tolerant form for matching: apostrophe or geresh, hyphen or maqaf
 * or space, and "קרית" or "קריית" all compare equal.
 */
export function normalizeCityName(name: string): string {
  return name
    .trim()
    .replace(/['`’׳]/g, "׳")
    .replace(/["”״]/g, "״")
    .replace(/[-–־]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/(^|\s)קרית(?=\s|$)/g, "$1קריית");
}

const BY_NORMALIZED = new Map(ISRAEL_CITIES.map((c) => [normalizeCityName(c), c]));

/** The list's own spelling of what was typed, or null when it isn't a listed city. */
export function resolveCity(input: string): string | null {
  return BY_NORMALIZED.get(normalizeCityName(input)) ?? null;
}

/** True only for a city exactly as the list spells it — what gets stored. */
export function isKnownCity(name: string): boolean {
  return BY_NORMALIZED.get(normalizeCityName(name)) === name;
}

/** Substring match, prefix matches first, capped so the dropdown stays scannable. */
export function searchCities(query: string, limit = 8, exclude: readonly string[] = []): string[] {
  const q = normalizeCityName(query);
  if (!q) return [];
  const hits = ISRAEL_CITIES.filter(
    (c) => !exclude.includes(c) && normalizeCityName(c).includes(q)
  );
  const starts = hits.filter((c) => normalizeCityName(c).startsWith(q));
  const rest = hits.filter((c) => !normalizeCityName(c).startsWith(q));
  return [...starts, ...rest].slice(0, limit);
}
