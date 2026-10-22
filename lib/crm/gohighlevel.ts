import "server-only";

import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Lead and event sync to GoHighLevel — Privacy Policy §12.2 / §13.1 name
 * GoHighLevel as the CRM the marketing team works from.
 *
 * GHL's "Inbound Webhook" workflow trigger accepts any JSON body and lets the
 * team map its fields onto a contact in the GHL UI, so this sends one flat
 * payload per event — contact details plus the event name as a tag — and the
 * mapping lives on their side. No GHL API key is needed: the webhook URL is the
 * credential, which is why it is server-side only and never reaches a browser.
 *
 * Client notes 2026-10-20 — sales and operations are kept apart, and every
 * event carries:
 *   - `category`  "sales" (meeting request, organisation sign-up),
 *                 "operations" (payment, benefit created, benefit assigned) or
 *                 "marketing" (everything that went to the CRM before);
 *   - `event_id`  unique per event and STABLE for the same real-world event,
 *                 so a GHL workflow can drop a repeat (the payment redirect
 *                 and CardCom's webhook both report one payment);
 *   - `event_type`, `status`, `occurred_at`, and `org_id` for B2B events.
 * Contacts are matched in GHL by email/phone ("Create/Update Contact"), and a
 * B2B event always carries the organisation's contact email, so one
 * organisation stays one contact; `org_id` is the stable key for opportunities.
 *
 * Each category can have its own webhook (GHL_SALES_WEBHOOK_URL,
 * GHL_OPERATIONS_WEBHOOK_URL, GHL_MARKETING_WEBHOOK_URL); any that is unset
 * falls back to GHL_WEBHOOK_URL, where a workflow branches on the category tag.
 *
 * Fire-and-forget on purpose. The user's action (a sign-up, a purchase) has
 * already succeeded when this is called; the CRM finding out a moment later, or
 * not at all, must never change what the user sees. So:
 *   - the request runs through `after()`, i.e. once the response has been sent,
 *     and never holds up the action that triggered it;
 *   - it is capped by a short timeout;
 *   - every failure is logged and swallowed.
 *
 * A no-op when no webhook URL is set (local, preview, or before the client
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
  | "business_meeting_requested"
  // Client notes 2026-10-19/20 — the operational B2B steps.
  | "b2b_payment_completed"
  | "b2b_benefit_created"
  | "b2b_benefit_assigned";

export type CrmCategory = "sales" | "operations" | "marketing";

const CATEGORY: Record<CrmEvent, CrmCategory> = {
  organization_registered: "sales",
  business_meeting_requested: "sales",
  b2b_payment_completed: "operations",
  b2b_benefit_created: "operations",
  b2b_benefit_assigned: "operations",
  patient_signup: "marketing",
  therapist_signup: "marketing",
  package_purchased: "marketing",
  gift_purchased: "marketing",
  newsletter_signup: "marketing",
};

/** What `status` says when the caller has nothing more specific. */
const DEFAULT_STATUS: Record<CrmEvent, string> = {
  organization_registered: "registered",
  business_meeting_requested: "requested",
  b2b_payment_completed: "paid",
  b2b_benefit_created: "created",
  b2b_benefit_assigned: "assigned",
  patient_signup: "registered",
  therapist_signup: "registered",
  package_purchased: "paid",
  gift_purchased: "paid",
  newsletter_signup: "subscribed",
};

const CATEGORY_URL_ENV: Record<CrmCategory, string> = {
  sales: "GHL_SALES_WEBHOOK_URL",
  operations: "GHL_OPERATIONS_WEBHOOK_URL",
  marketing: "GHL_MARKETING_WEBHOOK_URL",
};

export interface CrmContact {
  email?: string | null;
  phone?: string | null;
  /** Split into first/last for GHL's own contact fields. */
  fullName?: string | null;
  city?: string | null;
  companyName?: string | null;
}

/** Identity of one event — client notes 2026-10-20. */
export interface CrmEventMeta {
  /**
   * Unique per event; pass a deterministic one (e.g. `…:gift:<sendId>`) when
   * the same event can be reported twice. Defaults to a random UUID.
   */
  eventId?: string;
  orgId?: string | null;
  /** Defaults per event — "paid", "registered", … */
  status?: string;
}

type CrmExtra = Record<string, string | number | boolean | null | undefined>;

interface ResolvedMeta {
  eventId: string;
  status: string;
  orgId: string | null;
}

const TIMEOUT_MS = 4000;

function webhookUrl(category: CrmCategory): string | null {
  return (
    process.env[CATEGORY_URL_ENV[category]]?.trim() ||
    process.env.GHL_WEBHOOK_URL?.trim() ||
    null
  );
}

/** Whether events of this category (any, if omitted) reach a CRM webhook. */
export function isCrmEnabled(category?: CrmCategory): boolean {
  if (category) return Boolean(webhookUrl(category));
  return (Object.keys(CATEGORY_URL_ENV) as CrmCategory[]).some((c) => Boolean(webhookUrl(c)));
}

function splitName(fullName: string): { first: string; last: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

function resolveMeta(event: CrmEvent, meta: CrmEventMeta): ResolvedMeta {
  return {
    eventId: meta.eventId ?? randomUUID(),
    status: meta.status ?? DEFAULT_STATUS[event],
    orgId: meta.orgId ?? null,
  };
}

async function post(url: string, event: CrmEvent, contact: CrmContact, extra: CrmExtra, meta: ResolvedMeta) {
  const category = CATEGORY[event];
  const fullName = contact.fullName?.trim() ?? "";
  const { first, last } = splitName(fullName);
  const body = {
    // Free-form extras first, so they can never overwrite the identity fields.
    ...extra,
    event,
    event_type: event,
    event_id: meta.eventId,
    category,
    status: meta.status,
    org_id: meta.orgId ?? undefined,
    // A tag per category and per event lets a GHL workflow branch without
    // parsing `event`.
    tags: ["heali", category, event],
    source: "heali-website",
    occurred_at: new Date().toISOString(),
    email: contact.email?.trim().toLowerCase() || undefined,
    phone: contact.phone?.trim() || undefined,
    full_name: fullName || undefined,
    first_name: first || undefined,
    last_name: last || undefined,
    city: contact.city?.trim() || undefined,
    company_name: contact.companyName?.trim() || undefined,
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
      console.error("[crm] GHL webhook rejected", event, meta.eventId, res.status);
    }
  } catch (err) {
    console.error("[crm] GHL webhook failed", event, meta.eventId, err);
  }
}

/** Run once the response is out; outside a request (a job, a script) run now, unawaited. */
function runAfterResponse(task: () => Promise<void>) {
  try {
    after(task);
  } catch {
    void task();
  }
}

/**
 * Queue one CRM event. Returns immediately; never throws.
 *
 * Needs at least an email or a phone — a contact GHL can't match or create is
 * noise in the CRM, so those are dropped here rather than sent.
 */
export function syncLeadToCrm(
  event: CrmEvent,
  contact: CrmContact,
  extra: CrmExtra = {},
  meta: CrmEventMeta = {}
): void {
  const url = webhookUrl(CATEGORY[event]);
  if (!url) return;
  if (!contact.email?.trim() && !contact.phone?.trim()) return;

  const resolved = resolveMeta(event, meta);
  runAfterResponse(() => post(url, event, contact, extra, resolved));
}

/**
 * Queue one B2B event about an organisation. The contact is the organisation
 * itself — its contact email and name, read here — so every event for one
 * organisation lands on the same GHL contact. Returns immediately; never throws.
 */
export function syncOrgEventToCrm(
  event: CrmEvent,
  orgId: string,
  meta: Omit<CrmEventMeta, "orgId"> = {},
  extra: CrmExtra = {}
): void {
  const url = webhookUrl(CATEGORY[event]);
  if (!url) return;

  const resolved = resolveMeta(event, { ...meta, orgId });
  runAfterResponse(async () => {
    try {
      const { data: org } = await createAdminClient()
        .from("organizations")
        .select("legal_name, trade_name, contact_email")
        .eq("id", orgId)
        .maybeSingle();
      if (!org?.contact_email) return;
      await post(
        url,
        event,
        {
          email: org.contact_email as string,
          companyName: ((org.trade_name as string | null) || (org.legal_name as string | null)) ?? null,
        },
        { ...extra, legal_name: (org.legal_name as string | null) ?? undefined },
        resolved
      );
    } catch (err) {
      console.error("[crm] org event failed", event, resolved.eventId, err);
    }
  });
}
