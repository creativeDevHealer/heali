/**
 * Thin wrapper around the Google Places API (New) — therapist note #7.
 *
 * The note asks for clinic addresses to come from Google rather than free
 * text, so an address is always real and can later be pinned on a map. Two
 * calls do the whole job:
 *
 *   1. autocompleteAddress() — POST /v1/places:autocomplete, biased to Israel.
 *      Returns the suggestion list the therapist picks from.
 *   2. resolveAddress()      — GET  /v1/places/{id}, field-masked down to the
 *      address components, which is where the city (locality) and street
 *      (route + street_number) are split apart for us.
 *
 * The API key is server-side only and deliberately NOT NEXT_PUBLIC_: these run
 * from server actions, so the browser never sees it and the key can stay
 * referrer-unrestricted.
 *
 * Everything is guarded by `isPlacesEnabled()`. The key is still outstanding
 * with the client, so when it is missing the callers fall back to the static
 * city list they used before — same approach as the CardCom flag and the
 * location picker. Nothing breaks while we wait for the credential.
 */

const PLACES_BASE_URL = "https://places.googleapis.com/v1";

/** A one-line suggestion as shown in the dropdown. */
export interface AddressSuggestion {
  placeId: string;
  /** Usually the street line, or the settlement name for a city-only hit. */
  primary: string;
  /** The rest of the address — city, district, country. */
  secondary: string;
}

/** What a picked suggestion resolves to. `street` is empty for a city-only pick. */
export interface ResolvedAddress {
  city: string;
  street: string;
  /**
   * The place's coordinates — QA 2026-09-28 §4 (map view). Comes from the same
   * details call as the address components (same billing tier), so pinning the
   * clinic on the map costs nothing extra.
   */
  location?: { lat: number; lng: number };
}

export function isPlacesEnabled(): boolean {
  return Boolean(process.env.GOOGLE_MAPS_API_KEY);
}

function apiKey(): string {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) throw new Error("GOOGLE_MAPS_API_KEY is not set");
  return key;
}

interface PlacePrediction {
  placePrediction?: {
    placeId?: string;
    text?: { text?: string };
    structuredFormat?: {
      mainText?: { text?: string };
      secondaryText?: { text?: string };
    };
  };
}

/**
 * Address suggestions for what the therapist has typed so far.
 *
 * `sessionToken` groups the keystrokes of one lookup with the details call
 * that follows it, which is how Google bills an autocomplete session as a
 * single unit rather than per request. Generate one per field, reuse it until
 * a suggestion is picked, then throw it away.
 */
export async function autocompleteAddress(
  input: string,
  options: { sessionToken?: string; languageCode?: string } = {}
): Promise<AddressSuggestion[]> {
  if (!isPlacesEnabled()) return [];
  const query = input.trim();
  if (query.length < 2) return [];

  try {
    const res = await fetch(`${PLACES_BASE_URL}/places:autocomplete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey(),
      },
      body: JSON.stringify({
        input: query,
        // Israeli addresses only — a clinic outside the country cannot be
        // booked through the platform.
        includedRegionCodes: ["il"],
        languageCode: options.languageCode ?? "he",
        sessionToken: options.sessionToken,
      }),
      // Suggestions are per-keystroke and must never be served from a cache.
      cache: "no-store",
    });

    if (!res.ok) {
      console.error("[places] autocomplete failed:", res.status, await res.text());
      return [];
    }

    const json = (await res.json()) as { suggestions?: PlacePrediction[] };
    return (json.suggestions ?? [])
      .map((s) => s.placePrediction)
      .filter((p): p is NonNullable<PlacePrediction["placePrediction"]> => Boolean(p?.placeId))
      .map((p) => ({
        placeId: p.placeId!,
        primary: p.structuredFormat?.mainText?.text ?? p.text?.text ?? "",
        secondary: p.structuredFormat?.secondaryText?.text ?? "",
      }));
  } catch (err) {
    console.error("[places] autocomplete threw:", err);
    return [];
  }
}

interface AddressComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

/**
 * Split a picked place into the city and street the profile stores.
 *
 * `locality` is the city for towns; larger municipalities and unincorporated
 * places can come back with only `administrative_area_level_2`, so that is the
 * fallback rather than leaving the required field empty.
 */
export async function resolveAddress(
  placeId: string,
  options: { sessionToken?: string; languageCode?: string } = {}
): Promise<ResolvedAddress | null> {
  if (!isPlacesEnabled() || !placeId) return null;

  try {
    const params = new URLSearchParams({
      languageCode: options.languageCode ?? "he",
    });
    if (options.sessionToken) params.set("sessionToken", options.sessionToken);

    const res = await fetch(`${PLACES_BASE_URL}/places/${encodeURIComponent(placeId)}?${params}`, {
      headers: {
        "X-Goog-Api-Key": apiKey(),
        // Field mask is required by the API, and keeps the call in the cheapest
        // billing tier by asking for nothing we do not use. `location` sits in
        // the same tier as the address components.
        "X-Goog-FieldMask": "addressComponents,location",
      },
      cache: "no-store",
    });

    if (!res.ok) {
      console.error("[places] details failed:", res.status, await res.text());
      return null;
    }

    const json = (await res.json()) as {
      addressComponents?: AddressComponent[];
      location?: { latitude?: number; longitude?: number };
    };
    const components = json.addressComponents ?? [];
    const pick = (type: string) =>
      components.find((c) => c.types?.includes(type))?.longText ?? "";

    const city = pick("locality") || pick("administrative_area_level_2");
    const route = pick("route");
    const streetNumber = pick("street_number");
    const street = [route, streetNumber].filter(Boolean).join(" ");

    if (!city) return null;
    const lat = json.location?.latitude;
    const lng = json.location?.longitude;
    const location =
      typeof lat === "number" && typeof lng === "number" ? { lat, lng } : undefined;
    return { city, street, ...(location ? { location } : {}) };
  } catch (err) {
    console.error("[places] details threw:", err);
    return null;
  }
}
