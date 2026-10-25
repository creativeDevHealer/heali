/**
 * Loads the Google Maps JavaScript API in the browser — the discovery map view
 * (QA 2026-09-28 §4).
 *
 * The browser needs its own key: GOOGLE_MAPS_API_KEY is server-only and
 * deliberately unrestricted (lib/maps/places.ts), so it must never be shipped
 * to the client. NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY is a second key, meant to
 * be restricted to the site's domains and to the Maps JavaScript API only.
 *
 * Markers are AdvancedMarkerElement, which requires a map ID;
 * NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID should be a real one from Cloud Console, and
 * without it Google's documented DEMO_MAP_ID is used.
 *
 * Only the handful of API members the map uses are typed here, rather than
 * pulling in @types/google.maps for them.
 */

export interface LatLngLiteral {
  lat: number;
  lng: number;
}

export interface MapsEventListener {
  remove(): void;
}

export interface LatLngBoundsLiteral {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface GoogleMap {
  fitBounds(bounds: GoogleLatLngBounds | LatLngBoundsLiteral, padding?: number): void;
  setCenter(center: LatLngLiteral): void;
  setZoom(zoom: number): void;
  /** The visible area — the map-area filter's "search this area" (client notes 2026-10-25). */
  getBounds(): GoogleLatLngBounds | undefined;
  getZoom(): number | undefined;
  addListener(event: "idle", handler: () => void): MapsEventListener;
}

export interface GoogleLatLngBounds {
  extend(point: LatLngLiteral): GoogleLatLngBounds;
  toJSON(): LatLngBoundsLiteral;
}

export interface GoogleInfoWindow {
  setContent(content: Node | string): void;
  open(options: { map: GoogleMap; anchor?: GoogleAdvancedMarker }): void;
  close(): void;
  addListener(event: "closeclick", handler: () => void): MapsEventListener;
}

export interface GoogleAdvancedMarker {
  map: GoogleMap | null;
  addListener(event: "click", handler: () => void): MapsEventListener;
}

export interface GoogleCircle {
  setMap(map: GoogleMap | null): void;
}

export interface MapsLibrary {
  Map: new (element: HTMLElement, options: Record<string, unknown>) => GoogleMap;
  InfoWindow: new (options?: Record<string, unknown>) => GoogleInfoWindow;
  Circle: new (options: Record<string, unknown>) => GoogleCircle;
}

export interface MarkerLibrary {
  AdvancedMarkerElement: new (options: {
    map?: GoogleMap;
    position: LatLngLiteral;
    content?: HTMLElement;
    title?: string;
    gmpClickable?: boolean;
    zIndex?: number;
  }) => GoogleAdvancedMarker;
}

export interface CoreLibrary {
  LatLngBounds: new () => GoogleLatLngBounds;
}

export interface GoogleMapsApi {
  importLibrary(name: "maps"): Promise<MapsLibrary>;
  importLibrary(name: "marker"): Promise<MarkerLibrary>;
  importLibrary(name: "core"): Promise<CoreLibrary>;
}

type MapsWindow = Window & {
  google?: { maps?: GoogleMapsApi };
  __healiMapsReady?: () => void;
  gm_authFailure?: () => void;
};

export const MAPS_BROWSER_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY ?? "";
export const MAPS_MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID || "DEMO_MAP_ID";

let loading: Promise<GoogleMapsApi> | null = null;
const authFailureHandlers = new Set<() => void>();

/**
 * Google calls window.gm_authFailure when the key is rejected (wrong key,
 * referrer not allowed, API not enabled) — after the script itself loaded fine.
 */
export function onMapsAuthFailure(handler: () => void): () => void {
  authFailureHandlers.add(handler);
  return () => authFailureHandlers.delete(handler);
}

export function loadGoogleMaps(language: string): Promise<GoogleMapsApi> {
  const w = window as MapsWindow;
  if (w.google?.maps?.importLibrary) return Promise.resolve(w.google.maps);
  if (loading) return loading;
  if (!MAPS_BROWSER_KEY) return Promise.reject(new Error("NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY is not set"));

  w.gm_authFailure = () => authFailureHandlers.forEach((handler) => handler());

  loading = new Promise<GoogleMapsApi>((resolve, reject) => {
    w.__healiMapsReady = () => {
      const maps = w.google?.maps;
      if (maps) resolve(maps);
      else reject(new Error("Google Maps loaded without google.maps"));
    };
    const params = new URLSearchParams({
      key: MAPS_BROWSER_KEY,
      v: "weekly",
      loading: "async",
      callback: "__healiMapsReady",
      // The map's labels follow the site language; fixed for the page's life.
      language,
      region: "IL",
    });
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?${params}`;
    script.async = true;
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("Google Maps failed to load"));
    };
    document.head.appendChild(script);
  });
  return loading;
}
