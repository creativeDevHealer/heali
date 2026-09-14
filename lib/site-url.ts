/**
 * The site's public address, for links that leave the site — emails, QR
 * cards, OAuth redirects.
 *
 * NEXT_PUBLIC_SITE_URL wins when set, and it should be set in every deployed
 * environment. Without it, a Vercel deployment falls back to the project's own
 * production domain (a system variable Vercel always provides) instead of a
 * hard-coded guess, so a link can never point at a domain the site isn't
 * actually served from. When a custom domain is connected, Vercel reports that
 * domain here instead.
 */
export function publicSiteUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  const vercelDomain = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelDomain) return `https://${vercelDomain}`;
  return "http://localhost:3000";
}
