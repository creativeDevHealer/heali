/**
 * Booking with a package the patient holds — client notes 2026-10-04 (part 3).
 *
 * A patient who reached the therapist list through "מימוש טיפול"
 * (/discovery?walletPackageId=…, see redeem-link.ts) keeps the package on the
 * way to a therapist: the card and profile links carry it, and the booking page
 * prefers it as the way to pay. It is only a preference — the booking page
 * applies it when fetchUsablePackages says it can cover that therapist's
 * treatment, and otherwise carries on as if it weren't there.
 *
 * Client-safe.
 */

/** The booking page's own parameter for the package to pay with. */
export const BOOKING_PACKAGE_PARAM = "package";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A package id worth carrying in a link, or null for anything malformed. */
export function carriedPackageId(value: string | null | undefined): string | null {
  return value && UUID.test(value) ? value : null;
}

function withPackage(path: string, packageId: string | null | undefined): string {
  const id = carriedPackageId(packageId);
  return id ? `${path}?${BOOKING_PACKAGE_PARAM}=${encodeURIComponent(id)}` : path;
}

/** A therapist's profile, carrying the package to book with when there is one. */
export function practitionerHref(practitionerId: string, packageId?: string | null): string {
  return withPackage(`/practitioners/${practitionerId}`, packageId);
}

/** A therapist's booking page, with the package to pay with preselected when it applies. */
export function bookingHref(practitionerId: string, packageId?: string | null): string {
  return withPackage(`/practitioners/${practitionerId}/book`, packageId);
}
