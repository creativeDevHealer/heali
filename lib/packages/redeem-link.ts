/**
 * "מימוש טיפול" — redeeming a session from a package the patient holds
 * (client notes 2026-10-04). It leads to the therapists that package can
 * actually be booked with — its treatment types and specialties, on the
 * packages track — not the whole list.
 *
 * The discovery page reads the package itself (its own snapshot of what it
 * covers, which a "customer chooses" package or a later catalogue edit can
 * make differ from the catalogue row) — see lib/packages/redeem.ts.
 *
 * Client-safe: the wallet, the packages page and the confirmation email all
 * build the same link.
 */

export const WALLET_PACKAGE_PARAM = "walletPackageId";

export function redeemHref(patientPackageId: string): string {
  return `/discovery?${WALLET_PACKAGE_PARAM}=${encodeURIComponent(patientPackageId)}`;
}
