/**
 * A rectangle on the map — client notes 2026-10-25: "the filtering should be
 * by the map". The discovery map's "search this area" narrows the results to
 * therapists with a clinic inside the visible map, Airbnb-style.
 *
 * Client-safe: plain helpers only. The URL (lib/search/discovery-url.ts), the
 * search action and both map implementations share them, so a rectangle read
 * back from the address compares equal to the one the map produced.
 */

export interface MapBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** Four decimals is ~11 m — finer than any pin, and keeps the link short. */
const DECIMALS = 4;
const SCALE = 10 ** DECIMALS;

function isLat(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 90;
}

function isLng(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 180;
}

/**
 * A usable rectangle, or null. Arrives from the address and from a Server
 * Action argument, so nothing about its shape is assumed. `west > east` is a
 * rectangle across the antimeridian and is allowed (never the case in Israel,
 * but it costs nothing to get right).
 */
export function normaliseBounds(value: unknown): MapBounds | null {
  if (!value || typeof value !== "object") return null;
  const { south, west, north, east } = value as Record<string, unknown>;
  if (!isLat(south) || !isLat(north) || !isLng(west) || !isLng(east)) return null;
  if (south >= north || west === east) return null;
  return {
    south: Math.round(south * SCALE) / SCALE,
    west: Math.round(west * SCALE) / SCALE,
    north: Math.round(north * SCALE) / SCALE,
    east: Math.round(east * SCALE) / SCALE,
  };
}

/**
 * What a map reports for its viewport, rounded outward so nothing visible at
 * the edge falls outside the filter. Already at the address's precision, so it
 * survives the round trip through the URL unchanged.
 */
export function viewportBounds(raw: MapBounds): MapBounds {
  const clampLat = (v: number) => Math.max(-90, Math.min(90, v));
  const clampLng = (v: number) => Math.max(-180, Math.min(180, v));
  return {
    south: clampLat(Math.floor(raw.south * SCALE) / SCALE),
    west: clampLng(Math.floor(raw.west * SCALE) / SCALE),
    north: clampLat(Math.ceil(raw.north * SCALE) / SCALE),
    east: clampLng(Math.ceil(raw.east * SCALE) / SCALE),
  };
}

/** "south,west,north,east" — the address form, and an identity to compare by. */
export function boundsKey(b: MapBounds): string {
  return [b.south, b.west, b.north, b.east].map((v) => v.toFixed(DECIMALS)).join(",");
}

/** The inverse of boundsKey; null for anything malformed. */
export function parseBoundsKey(raw: string | null | undefined): MapBounds | null {
  if (!raw) return null;
  const parts = raw.split(",").map((part) => Number(part.trim()));
  if (parts.length !== 4) return null;
  const [south, west, north, east] = parts;
  return normaliseBounds({ south, west, north, east });
}

export function boundsContain(b: MapBounds, point: { lat: number; lng: number }): boolean {
  if (point.lat < b.south || point.lat > b.north) return false;
  return b.west <= b.east
    ? point.lng >= b.west && point.lng <= b.east
    : point.lng >= b.west || point.lng <= b.east;
}

export function boundsCentre(b: MapBounds): { lat: number; lng: number } {
  const east = b.west <= b.east ? b.east : b.east + 360;
  let lng = (b.west + east) / 2;
  if (lng > 180) lng -= 360;
  return { lat: (b.south + b.north) / 2, lng };
}
