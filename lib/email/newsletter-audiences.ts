import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingColumnError, isMissingTableError } from "@/lib/supabase/schema-errors";
import { MARKETING_OPT_OUT_COLUMN } from "@/lib/email/marketing";
import { israelWallClockToUtc } from "@/lib/availability/app-time";

/**
 * Who an admin newsletter goes to — client notes 2026-10-25: "a regular
 * newsletter sent to specific audiences: all clients, specific clients, or
 * specific practitioners by filter — all practitioners in Tel Aviv, everyone
 * who does acupuncture, all clients from a certain city, from a certain
 * package, who purchased in a certain time."
 *
 * Three audiences:
 *   - subscribers   — the homepage newsletter list (newsletter_signups), as before
 *   - patients      — patient accounts, narrowed by city (patient_profiles.city),
 *                     a purchased package and/or purchase dates (patient_packages),
 *                     and a treatment type they booked (confirmed or completed bookings)
 *   - practitioners — therapist accounts, narrowed by city (the profile city or
 *                     any clinic city) and treatment type (the profile's types or
 *                     an approved treatment block); approved therapists only by default
 * Every filter narrows; leaving them all empty means the whole audience.
 *
 * Consent. A newsletter is marketing, so it follows the rules the lifecycle
 * emails already use (lib/email/marketing.ts, lib/inngest/lifecycle-emails.ts):
 *   - subscribers opted in on the homepage form and drop out with
 *     newsletter_signups.unsubscribed_at (/newsletter-unsubscribe);
 *   - accounts may receive marketing until they opt out —
 *     users.marketing_emails_opted_out_at, set by the /unsubscribe link every
 *     marketing email carries — and blocked accounts never get any;
 *   - and across the two: an address unsubscribed from the newsletter list is
 *     left out of the account audiences too, and the dispatcher skips a
 *     subscriber whose account opted out. "Unsubscribe" means one thing to the
 *     person clicking it, whichever list the link came from.
 * The dispatcher checks all of this again at send time.
 *
 * Cities are free text everywhere (patients type them, therapists list clinic
 * cities), so the city filter matches by containment, case-insensitively: "תל
 * אביב" finds "תל אביב-יפו". The live count shows the admin what matched.
 */

export type NewsletterAudience =
  | { kind: "subscribers" }
  | {
      kind: "patients";
      city?: string;
      packageId?: string;
      /** YYYY-MM-DD, Israel time, inclusive. */
      purchasedFrom?: string;
      purchasedTo?: string;
      domainId?: string;
    }
  | { kind: "practitioners"; city?: string; domainId?: string; approvedOnly?: boolean };

export type NewsletterLocaleFilter = "all" | "he" | "en";

export interface AudienceRecipient {
  /** newsletter_signups.id for subscribers, users.id for accounts. */
  id: string;
  email: string;
  locale: "he" | "en";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE = 1000;

function optionalText(value: unknown, max: number): string | undefined | null {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.trim().length > max) return null;
  return value.trim() || undefined;
}

function optionalMatch(value: unknown, pattern: RegExp): string | undefined | null {
  if (value === undefined || value === null || value === "") return undefined;
  return typeof value === "string" && pattern.test(value) ? value : null;
}

/** Validate what the admin screen sent; null when anything is off. */
export function parseNewsletterAudience(input: unknown): NewsletterAudience | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  if (raw.kind === "subscribers") return { kind: "subscribers" };
  const city = optionalText(raw.city, 80);
  const domainId = optionalMatch(raw.domainId, UUID);
  if (city === null || domainId === null) return null;
  if (raw.kind === "practitioners") {
    return { kind: "practitioners", city, domainId, approvedOnly: raw.approvedOnly !== false };
  }
  if (raw.kind !== "patients") return null;
  const packageId = optionalMatch(raw.packageId, UUID);
  const purchasedFrom = optionalMatch(raw.purchasedFrom, DATE);
  const purchasedTo = optionalMatch(raw.purchasedTo, DATE);
  if (packageId === null || purchasedFrom === null || purchasedTo === null) return null;
  if (purchasedFrom && purchasedTo && purchasedFrom > purchasedTo) return null;
  return { kind: "patients", city, packageId, purchasedFrom, purchasedTo, domainId };
}

/** The filters worth keeping on the campaign row — empty ones dropped. */
export function audienceFilterRecord(audience: NewsletterAudience): Record<string, unknown> {
  return Object.fromEntries(Object.entries(audience)
    .filter(([key, value]) => key !== "kind" && value !== undefined && value !== ""));
}

type Admin = ReturnType<typeof createAdminClient>;
type PageResult = { data: unknown[] | null; error: { code?: string; message?: string } | null };

/** Every row of a query, a page at a time. `build` adds the range. */
async function allRows<T>(build: (from: number, to: number) => PromiseLike<PageResult>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw Object.assign(new Error(error.message ?? "query failed"), { code: error.code });
    rows.push(...((data ?? []) as T[]));
    if ((data ?? []).length < PAGE) return rows;
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function normaliseCity(value: string): string {
  return value.trim().toLocaleLowerCase();
}

/** Israel-midnight bounds for a YYYY-MM-DD range, as ISO strings. */
function israelDayStart(date: string, addDays = 0): string {
  const [y, m, d] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + addDays)).toISOString().slice(0, 10);
  return new Date(israelWallClockToUtc(shifted, "00:00")).toISOString();
}

function intersect(current: Set<string> | null, next: Set<string>): Set<string> {
  if (!current) return next;
  return new Set([...current].filter((id) => next.has(id)));
}

/** Addresses unsubscribed from the newsletter list, lowercased. */
async function unsubscribedAddresses(admin: Admin): Promise<Set<string>> {
  try {
    const rows = await allRows<{ email: string }>((from, to) =>
      admin.from("newsletter_signups").select("email").not("unsubscribed_at", "is", null)
        .order("id").range(from, to));
    return new Set(rows.map((row) => row.email.trim().toLowerCase()));
  } catch (error) {
    // No list yet, or no unsubscribe column yet: then nobody has unsubscribed from it.
    if (isMissingTableError(error as never) || isMissingColumnError(error as never)) return new Set();
    throw error;
  }
}

interface UserRow {
  id: string;
  email: string | null;
  locale: string | null;
  is_blocked: boolean | null;
  [MARKETING_OPT_OUT_COLUMN]?: string | null;
}

/**
 * Accounts of `role`, all of them or those in `ids`, that may receive
 * marketing. The opt-out column comes from db/migrations/2026-10-lifecycle-emails.sql;
 * before it, nobody can have opted out, so it's simply not read.
 */
async function eligibleAccounts(
  admin: Admin,
  role: "patient" | "practitioner",
  ids: Set<string> | null,
  localeFilter: NewsletterLocaleFilter
): Promise<AudienceRecipient[]> {
  const load = async (columns: string): Promise<UserRow[]> => {
    if (!ids) {
      return allRows<UserRow>((from, to) =>
        admin.from("users").select(columns).eq("role", role).order("id").range(from, to));
    }
    const list = [...ids];
    const rows: UserRow[] = [];
    for (let i = 0; i < list.length; i += 200) {
      const { data, error } = await admin.from("users").select(columns).eq("role", role)
        .in("id", list.slice(i, i + 200));
      if (error) throw Object.assign(new Error(error.message), { code: error.code });
      rows.push(...((data ?? []) as unknown as UserRow[]));
    }
    return rows;
  };
  let users: UserRow[];
  try {
    users = await load(`id, email, locale, is_blocked, ${MARKETING_OPT_OUT_COLUMN}`);
  } catch (error) {
    if (!isMissingColumnError(error as never)) throw error;
    users = await load("id, email, locale, is_blocked");
  }

  const unsubscribed = await unsubscribedAddresses(admin);
  const seen = new Set<string>();
  const recipients: AudienceRecipient[] = [];
  for (const user of users) {
    const email = user.email?.trim().toLowerCase();
    if (!email || user.is_blocked || user[MARKETING_OPT_OUT_COLUMN] || unsubscribed.has(email) || seen.has(email)) continue;
    const locale = user.locale === "en" ? "en" : "he";
    if (localeFilter !== "all" && locale !== localeFilter) continue;
    seen.add(email);
    recipients.push({ id: user.id, email, locale });
  }
  return recipients;
}

async function patientIds(
  admin: Admin,
  audience: Extract<NewsletterAudience, { kind: "patients" }>
): Promise<Set<string> | null> {
  let ids: Set<string> | null = null;
  if (audience.city) {
    const pattern = `%${escapeLike(audience.city)}%`;
    const rows = await allRows<{ user_id: string }>((from, to) =>
      admin.from("patient_profiles").select("user_id").ilike("city", pattern).order("user_id").range(from, to));
    ids = intersect(ids, new Set(rows.map((row) => row.user_id)));
  }
  // "From a certain package, who purchased in a certain time": the holders of
  // a patient_packages row, by catalogue package and/or the day it was bought.
  if (audience.packageId || audience.purchasedFrom || audience.purchasedTo) {
    const rows = await allRows<{ patient_id: string }>((from, to) => {
      let query = admin.from("patient_packages").select("patient_id");
      if (audience.packageId) query = query.eq("package_id", audience.packageId);
      if (audience.purchasedFrom) query = query.gte("created_at", israelDayStart(audience.purchasedFrom));
      if (audience.purchasedTo) query = query.lt("created_at", israelDayStart(audience.purchasedTo, 1));
      return query.order("id").range(from, to);
    });
    ids = intersect(ids, new Set(rows.map((row) => row.patient_id)));
  }
  // "Everyone who does acupuncture": a treatment of that type booked and
  // accepted — requests that were declined or cancelled don't count.
  if (audience.domainId) {
    const rows = await allRows<{ patient_id: string }>((from, to) =>
      admin.from("bookings").select("patient_id").eq("domain_id", audience.domainId!)
        .in("status", ["confirmed", "completed"]).order("id").range(from, to));
    ids = intersect(ids, new Set(rows.map((row) => row.patient_id)));
  }
  return ids;
}

async function practitionerIds(
  admin: Admin,
  audience: Extract<NewsletterAudience, { kind: "practitioners" }>
): Promise<Set<string> | null> {
  if (!audience.city && !audience.domainId && !audience.approvedOnly) return null;
  const profiles = await allRows<{
    id: string; user_id: string; city: string | null; clinic_cities: string[] | null;
    domain_ids: string[] | null; verification_status: string;
  }>((from, to) =>
    admin.from("practitioner_profiles").select("id, user_id, city, clinic_cities, domain_ids, verification_status")
      .order("id").range(from, to));

  let blockDomainProfiles = new Set<string>();
  if (audience.domainId) {
    try {
      const rows = await allRows<{ practitioner_id: string }>((from, to) =>
        admin.from("practitioner_treatment_types").select("practitioner_id")
          .eq("domain_id", audience.domainId!).eq("status", "approved").order("id").range(from, to));
      blockDomainProfiles = new Set(rows.map((row) => row.practitioner_id));
    } catch (error) {
      // Before the treatment-blocks table, the profile's own types are the whole answer.
      if (!isMissingTableError(error as never)) throw error;
    }
  }

  const city = audience.city ? normaliseCity(audience.city) : null;
  const ids = new Set<string>();
  for (const profile of profiles) {
    if (audience.approvedOnly && profile.verification_status !== "approved") continue;
    if (city && ![profile.city, ...(profile.clinic_cities ?? [])]
      .some((value) => value && normaliseCity(value).includes(city))) continue;
    if (audience.domainId && !(profile.domain_ids ?? []).includes(audience.domainId) &&
        !blockDomainProfiles.has(profile.id)) continue;
    ids.add(profile.user_id);
  }
  return ids;
}

/** Everyone the campaign would go to right now, deduplicated by address. */
export async function resolveNewsletterAudience(
  audience: NewsletterAudience,
  localeFilter: NewsletterLocaleFilter
): Promise<AudienceRecipient[]> {
  const admin = createAdminClient();
  if (audience.kind === "subscribers") {
    const rows = await allRows<{ id: string; email: string; locale: string }>((from, to) => {
      let query = admin.from("newsletter_signups").select("id, email, locale")
        .is("unsubscribed_at", null).order("id").range(from, to);
      if (localeFilter !== "all") query = query.eq("locale", localeFilter);
      return query;
    });
    return rows.map((row) => ({ id: row.id, email: row.email, locale: row.locale === "en" ? "en" : "he" }));
  }
  if (audience.kind === "patients") {
    return eligibleAccounts(admin, "patient", await patientIds(admin, audience), localeFilter);
  }
  return eligibleAccounts(admin, "practitioner", await practitionerIds(admin, audience), localeFilter);
}

/**
 * Whether account audiences can be sent yet — their recipient table comes with
 * db/migrations/2026-10-admin-email-audiences.sql.
 */
export async function accountAudiencesReady(): Promise<boolean> {
  const { error } = await createAdminClient().from("admin_email_campaign_user_recipients")
    .select("campaign_id", { count: "exact", head: true }).limit(1);
  return !error;
}
