import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingColumnError } from "@/lib/supabase/schema-errors";
import { publicSiteUrl } from "@/lib/site-url";

/**
 * Opting out of marketing email — client notes 2026-10-04 (part 3).
 *
 * The lifecycle emails (a follow-up after registration, a thank-you after the
 * first treatment, a nudge halfway through a package, an offer of another one
 * after its last session) are marketing, so each carries a way out. Heali had
 * none: no consent flag, no unsubscribe. Booking, order and payment emails are
 * not marketing and keep arriving whatever is set here.
 *
 * The link has to work from an inbox without signing in, so it carries the
 * account id and an HMAC of it. The key is EMAIL_UNSUBSCRIBE_SECRET, or the
 * service-role key when that isn't set — server-only either way, and an HMAC
 * never reveals its key. Without either, no link is offered and nothing can be
 * verified.
 *
 * Stored as `users.marketing_emails_opted_out_at` (null = subscribed),
 * db/migrations/2026-10-lifecycle-emails.sql. Until that has run, nobody reads
 * as opted out and saving a choice reports failure.
 */

export const MARKETING_OPT_OUT_COLUMN = "marketing_emails_opted_out_at";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function signingKey(): string | null {
  return (
    process.env.EMAIL_UNSUBSCRIBE_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    null
  );
}

function tokenFor(userId: string): string | null {
  const key = signingKey();
  if (!key) return null;
  return createHmac("sha256", key).update(`marketing-unsubscribe:${userId}`).digest("base64url");
}

function newsletterTokenFor(signupId: string): string | null {
  const key = signingKey();
  return key ? createHmac("sha256", key).update(`newsletter-unsubscribe:${signupId}`).digest("base64url") : null;
}

export function isValidNewsletterUnsubscribeToken(signupId: string, token: string): boolean {
  if (!UUID_PATTERN.test(signupId) || !token) return false;
  const expected = newsletterTokenFor(signupId);
  if (!expected) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function newsletterQuery(signupId: string): string | null {
  const token = newsletterTokenFor(signupId);
  return token ? `n=${encodeURIComponent(signupId)}&t=${encodeURIComponent(token)}` : null;
}

export function newsletterUnsubscribeUrl(signupId: string): string | null {
  const query = newsletterQuery(signupId);
  return query ? `${publicSiteUrl()}/newsletter-unsubscribe?${query}` : null;
}

export function newsletterUnsubscribeHeaders(signupId: string): Record<string, string> | undefined {
  const query = newsletterQuery(signupId);
  return query ? {
    "List-Unsubscribe": `<${publicSiteUrl()}/api/email/unsubscribe?${query}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  } : undefined;
}

export async function setNewsletterOptOut(signupId: string): Promise<boolean> {
  if (!UUID_PATTERN.test(signupId)) return false;
  const { error } = await createAdminClient().from("newsletter_signups")
    .update({ unsubscribed_at: new Date().toISOString() }).eq("id", signupId);
  return !error;
}

/** Whether `token` is the one this account's links carry. */
export function isValidUnsubscribeToken(userId: string, token: string): boolean {
  if (!UUID_PATTERN.test(userId) || !token) return false;
  const expected = tokenFor(userId);
  if (!expected) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function signedQuery(userId: string): string | null {
  const token = tokenFor(userId);
  return token ? `u=${encodeURIComponent(userId)}&t=${encodeURIComponent(token)}` : null;
}

/** The unsubscribe page for this account — the link in the email's footer. */
export function unsubscribeUrl(userId: string): string | null {
  const query = signedQuery(userId);
  return query ? `${publicSiteUrl()}/unsubscribe?${query}` : null;
}

/**
 * List-Unsubscribe with one-click (RFC 8058) — the "Unsubscribe" button mail
 * clients show beside the sender, which Gmail and Yahoo expect on marketing
 * mail. It posts to /api/email/unsubscribe.
 */
export function unsubscribeHeaders(userId: string): Record<string, string> | undefined {
  const query = signedQuery(userId);
  if (!query) return undefined;
  return {
    "List-Unsubscribe": `<${publicSiteUrl()}/api/email/unsubscribe?${query}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/** Read off a `users` row fetched with `*`, so it works before the migration. */
export function hasOptedOutOfMarketing(user: Record<string, unknown> | null | undefined): boolean {
  return Boolean(user?.[MARKETING_OPT_OUT_COLUMN]);
}

/**
 * Opt the account out (or back in). Callers verify the token first. Returns
 * false when nothing was saved — an unknown account, or the column not there yet.
 */
export async function setMarketingOptOut(userId: string, optedOut: boolean): Promise<boolean> {
  if (!UUID_PATTERN.test(userId)) return false;
  const { data, error } = await createAdminClient()
    .from("users")
    .update({ [MARKETING_OPT_OUT_COLUMN]: optedOut ? new Date().toISOString() : null })
    .eq("id", userId)
    .select("id");
  if (error) {
    if (isMissingColumnError(error)) {
      console.error("[setMarketingOptOut] run db/migrations/2026-10-lifecycle-emails.sql first");
    } else {
      console.error("[setMarketingOptOut] update failed:", error);
    }
    return false;
  }
  return Boolean(data && data.length > 0);
}

/** The current choice, for the unsubscribe page. Null when the account doesn't exist. */
export async function marketingOptOutStatus(userId: string): Promise<{ optedOut: boolean } | null> {
  if (!UUID_PATTERN.test(userId)) return null;
  // `*` so this reads before the migration adds the column.
  const { data } = await createAdminClient().from("users").select("*").eq("id", userId).maybeSingle();
  return data ? { optedOut: hasOptedOutOfMarketing(data) } : null;
}
