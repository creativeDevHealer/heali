import "server-only";

import { after } from "next/server";

/**
 * Lead sync to GoHighLevel — Privacy Policy §12.2 / §13.1 name GoHighLevel as
 * the CRM the marketing team works from.
 *
 * GHL's "Inbound Webhook" workflow trigger accepts any JSON body and lets the
 * team map its fields onto a contact in the GHL UI, so this sends one flat
 * payload per event — contact details plus the event name as a tag — and the
 * mapping lives on their side. No GHL API key is needed: the webhook URL is the
 * credential, which is why it is server-side only.
 *
 * Fire-and-forget on purpose. The user's action (a sign-up, a purchase) has
 * already succeeded when this is called; the CRM finding out a moment later, or
 * not at all, must never change what the user sees. So:
 *   - the request runs through `after()`, i.e. once the response has been sent,
 *     and never holds up the action that triggered it;
 *   - it is capped by a short timeout;
 *   - every failure is logged and swallowed.
 *
 * A no-op when GHL_WEBHOOK_URL is unset (local, preview, or before the client
 * hands over the webhook).
 */

export type CrmEvent =
  | "patient_signup"
  | "therapist_signup"
  | "organization_registered"
  | "package_purchased"
  | "gift_purchased"
  // Figma §6.9 — the homepage newsletter form. Email only.
  | "newsletter_signup"
  // Client notes 2026-10-19 — "book an intro meeting" on the business page.
  | "business_meeting_requested";

export interface CrmContact {
  email?: string | null;
  phone?: string | null;
  /** Split into first/last for GHL's own contact fields. */
  fullName?: string | null;
  city?: string | null;
  companyName?: string | null;
}

type CrmExtra = Record<string, string | number | boolean | null | undefined>;

const TIMEOUT_MS = 4000;

export function isCrmEnabled(): boolean {
  return Boolean(process.env.GHL_WEBHOOK_URL?.trim());
}

function splitName(fullName: string): { first: string; last: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

async function post(url: string, event: CrmEvent, contact: CrmContact, extra: CrmExtra) {
  const fullName = contact.fullName?.trim() ?? "";
  const { first, last } = splitName(fullName);
  const body = {
    event,
    // A tag per event lets a GHL workflow branch without parsing `event`.
    tags: ["heali", event],
    source: "heali-website",
    occurred_at: new Date().toISOString(),
    email: contact.email?.trim().toLowerCase() || undefined,
    phone: contact.phone?.trim() || undefined,
    full_name: fullName || undefined,
    first_name: first || undefined,
    last_name: last || undefined,
    city: contact.city?.trim() || undefined,
    company_name: contact.companyName?.trim() || undefined,
    ...extra,
  };

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error("[crm] GHL webhook rejected", event, res.status);
    }
  } catch (err) {
    console.error("[crm] GHL webhook failed", event, err);
  }
}

/**
 * Queue one CRM event. Returns immediately; never throws.
 *
 * Needs at least an email or a phone — a contact GHL can't match or create is
 * noise in the CRM, so those are dropped here rather than sent.
 */
export function syncLeadToCrm(event: CrmEvent, contact: CrmContact, extra: CrmExtra = {}): void {
  const url = process.env.GHL_WEBHOOK_URL?.trim();
  if (!url) return;
  if (!contact.email?.trim() && !contact.phone?.trim()) return;

  const task = () => post(url, event, contact, extra);
  try {
    after(task);
  } catch {
    // Outside a request scope (a script, a background job) there is no
    // "after the response" — send it now, still without awaiting it.
    void task();
  }
}
