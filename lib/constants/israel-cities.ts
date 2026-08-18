/**
 * Israeli cities used for the city autocomplete on the registration forms.
 *
 * Extracted here so the patient (#12) and practitioner registration forms share
 * one list instead of drifting apart. The `cities` DB table is the long-term
 * source of truth; this static list keeps the forms usable without a round-trip
 * on first paint.
 */
export const ISRAEL_CITIES = [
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
] as const;

/** Case-insensitive substring match, capped so the dropdown stays scannable. */
export function searchCities(query: string, limit = 8): string[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  return ISRAEL_CITIES.filter((c) => c.includes(trimmed)).slice(0, limit);
}
