/**
 * Approximate centre coordinates for Israeli cities — patient note P22.
 *
 * "Near my location" needs to turn a browser geolocation fix into a city the
 * search can actually filter by, and the platform filters by city name. A
 * static table does that with no API key and no request per search; the
 * accuracy needed is "which city is this", for which city centres are ample.
 *
 * Coordinates are decimal degrees, WGS84.
 */
import { normalizeCityName } from "./israel-cities";

export const CITY_COORDINATES: Record<string, { lat: number; lng: number }> = {
  "תל אביב": { lat: 32.0853, lng: 34.7818 },
  "ירושלים": { lat: 31.7683, lng: 35.2137 },
  "חיפה": { lat: 32.794, lng: 34.9896 },
  "ראשון לציון": { lat: 31.973, lng: 34.7925 },
  "פתח תקווה": { lat: 32.0878, lng: 34.8878 },
  "אשדוד": { lat: 31.8014, lng: 34.6435 },
  "נתניה": { lat: 32.3215, lng: 34.8532 },
  "באר שבע": { lat: 31.2518, lng: 34.7913 },
  "בני ברק": { lat: 32.0809, lng: 34.8338 },
  "חולון": { lat: 32.0117, lng: 34.7725 },
  "רמת גן": { lat: 32.0684, lng: 34.8248 },
  "אשקלון": { lat: 31.6688, lng: 34.5743 },
  "רחובות": { lat: 31.8928, lng: 34.8113 },
  "בת ים": { lat: 32.0171, lng: 34.7454 },
  "הרצליה": { lat: 32.1663, lng: 34.8433 },
  "כפר סבא": { lat: 32.175, lng: 34.9070 },
  "מודיעין": { lat: 31.8928, lng: 35.0104 },
  "רעננה": { lat: 32.1848, lng: 34.8713 },
  "הוד השרון": { lat: 32.15, lng: 34.8886 },
  "רמלה": { lat: 31.9288, lng: 34.8667 },
  "לוד": { lat: 31.9515, lng: 34.8953 },
  "נצרת": { lat: 32.6996, lng: 35.3035 },
  "עפולה": { lat: 32.6078, lng: 35.2897 },
  "נהריה": { lat: 33.0058, lng: 35.0946 },
  "עכו": { lat: 32.9281, lng: 35.0818 },
  "קריית אתא": { lat: 32.8114, lng: 35.1128 },
  "קריית גת": { lat: 31.61, lng: 34.7642 },
  "קריית מוצקין": { lat: 32.8386, lng: 35.0733 },
  "קריית ים": { lat: 32.8478, lng: 35.0686 },
  "קריית ביאליק": { lat: 32.8272, lng: 35.0861 },
  "אילת": { lat: 29.5577, lng: 34.9519 },
  "טבריה": { lat: 32.7922, lng: 35.5312 },
  "צפת": { lat: 32.9646, lng: 35.4960 },
  "כרמיאל": { lat: 32.9192, lng: 35.2951 },
  "אום אל-פחם": { lat: 32.5194, lng: 35.1528 },
  "טירה": { lat: 32.2333, lng: 34.95 },
  "טייבה": { lat: 32.2667, lng: 35.0 },
  "רהט": { lat: 31.3925, lng: 34.7542 },
  "דימונה": { lat: 31.0686, lng: 35.0333 },
  "ערד": { lat: 31.2589, lng: 35.2125 },
  "מגדל העמק": { lat: 32.6753, lng: 35.2411 },
  "אור יהודה": { lat: 32.0306, lng: 34.8536 },
  "גבעתיים": { lat: 32.0722, lng: 34.8103 },
  "נשר": { lat: 32.7686, lng: 35.0433 },
  "טירת כרמל": { lat: 32.7606, lng: 34.9722 },
  "יבנה": { lat: 31.8781, lng: 34.7386 },
  "אור עקיבא": { lat: 32.5089, lng: 34.9192 },
  "גבעת שמואל": { lat: 32.0778, lng: 34.8483 },
  "פרדס חנה-כרכור": { lat: 32.4739, lng: 34.9756 },
  "זכרון יעקב": { lat: 32.5711, lng: 34.9528 },
  "חדרה": { lat: 32.4342, lng: 34.9197 },
  "שדרות": { lat: 31.5247, lng: 34.5947 },
  "קריית שמונה": { lat: 33.2075, lng: 35.5697 },
  "מעלות-תרשיחא": { lat: 33.0164, lng: 35.2708 },
  "מעלה אדומים": { lat: 31.7772, lng: 35.2978 },
  "ביתר עילית": { lat: 31.6961, lng: 35.1136 },
  "אלעד": { lat: 32.0522, lng: 34.9508 },
  "בית שמש": { lat: 31.7497, lng: 34.9886 },
  "ראש העין": { lat: 32.0956, lng: 34.9567 },
  "שוהם": { lat: 31.9989, lng: 34.9469 },
  "גני תקווה": { lat: 32.0644, lng: 34.8722 },
  "נס ציונה": { lat: 31.9294, lng: 34.7986 },
  "גדרה": { lat: 31.8139, lng: 34.7783 },
  "קריית מלאכי": { lat: 31.7311, lng: 34.7469 },
};

const EARTH_RADIUS_KM = 6371;

/** Great-circle distance in kilometres. */
export function distanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

export interface NearbyCity {
  name: string;
  km: number;
}

let centresByKey: Map<string, { lat: number; lng: number }> | null = null;

/**
 * A city's centre from the table above, by any spelling of its name
 * ("תל אביב - יפו" finds "תל אביב"); null when the table doesn't list it.
 * What "near my location" measures with when the Google geocoder isn't
 * configured (client notes 2026-10-04 §6).
 */
export function cityCentre(name: string): { lat: number; lng: number } | null {
  centresByKey ??= new Map(
    Object.entries(CITY_COORDINATES).map(([city, point]) => [normalizeCityName(city), point])
  );
  return centresByKey.get(normalizeCityName(name)) ?? null;
}

/** Cities nearest to a position, closest first. */
export function citiesNear(
  position: { lat: number; lng: number },
  limit = 8
): NearbyCity[] {
  return Object.entries(CITY_COORDINATES)
    .map(([name, coords]) => ({ name, km: Math.round(distanceKm(position, coords)) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, limit);
}
