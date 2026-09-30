/**
 * The distances the discovery radius filter offers — QA 2026-09-28 §4. Shared by
 * the filter UI and the server, which accepts nothing else.
 */
export const RADIUS_OPTIONS_KM = [5, 10, 20, 50] as const;
export type RadiusKm = (typeof RADIUS_OPTIONS_KM)[number];

export function isRadiusKm(value: unknown): value is RadiusKm {
  return typeof value === "number" && (RADIUS_OPTIONS_KM as readonly number[]).includes(value);
}

/** What "near my location" starts from when the radius filter is available. */
export const NEAR_ME_DEFAULT_RADIUS_KM: RadiusKm = 10;
