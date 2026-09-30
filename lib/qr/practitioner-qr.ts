import { publicSiteUrl } from "@/lib/site-url";

/**
 * The two addresses a therapist's QR token produces — PRD §9.3.
 *
 * The token is the secret the scan page looks it up by (never the public
 * profile id, see app/api/practitioner-qr/route.ts), so both carry it.
 */

/** What the QR code encodes: the page a patient lands on when they scan it. */
export function practitionerScanUrl(qrToken: string): string {
  return `${publicSiteUrl()}/scan/${encodeURIComponent(qrToken)}`;
}

/**
 * The QR code as a hosted PNG, for email. Gmail and Outlook strip images
 * embedded as data: URLs, so the approval email links to this instead.
 */
export function practitionerQrImageUrl(qrToken: string): string {
  return `${publicSiteUrl()}/api/practitioner-qr/${encodeURIComponent(qrToken)}.png`;
}

/** The QR code's colours and quiet zone, the same on the printed card and in email. */
export const QR_STYLE = {
  margin: 2,
  color: { dark: "#21544E", light: "#FFFFFF" },
} as const;
