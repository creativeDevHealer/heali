import "server-only";

import { createSign } from "node:crypto";

/**
 * Reads Google Analytics 4 back into the admin panel (client, 2026-09-11:
 * "I would like to see this data and dashboard inside the Admin panel").
 *
 * The site sends its data to GA through the gtag base tag and trackEvent();
 * this is the other direction — the GA4 Data API, authenticated as a Google
 * service account that has Viewer access to the property. Plain REST and a
 * self-signed JWT, so no Google SDK is pulled into the bundle.
 *
 * Configured with GA4_PROPERTY_ID and either GA4_SERVICE_ACCOUNT_JSON (the key
 * file's contents, raw or base64) or GA4_CLIENT_EMAIL + GA4_PRIVATE_KEY.
 */

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_URL = "https://analyticsdata.googleapis.com/v1beta";
const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
/** The Data API's cap on requests per batchRunReports call. */
const BATCH_SIZE = 5;

interface Ga4Credentials {
  propertyId: string;
  clientEmail: string;
  privateKey: string;
}

export class Ga4Error extends Error {}

export function ga4Credentials(): Ga4Credentials | null {
  const propertyId = process.env.GA4_PROPERTY_ID?.trim().replace(/^properties\//, "");
  let clientEmail = process.env.GA4_CLIENT_EMAIL?.trim();
  let privateKey = process.env.GA4_PRIVATE_KEY;

  const json = process.env.GA4_SERVICE_ACCOUNT_JSON?.trim();
  if (json) {
    try {
      const raw = json.startsWith("{") ? json : Buffer.from(json, "base64").toString("utf8");
      const parsed = JSON.parse(raw) as { client_email?: string; private_key?: string };
      clientEmail = clientEmail || parsed.client_email;
      privateKey = privateKey || parsed.private_key;
    } catch {
      // A malformed value reads as "not configured" rather than crashing the page.
    }
  }

  if (!propertyId || !clientEmail || !privateKey) return null;
  // Env editors often store the key's newlines as a literal "\n".
  return { propertyId, clientEmail, privateKey: privateKey.replace(/\\n/g, "\n") };
}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function accessToken(creds: Ga4Credentials): Promise<string> {
  if (cachedToken && cachedToken.expiresAt - 60_000 > Date.now()) return cachedToken.value;

  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: creds.clientEmail,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  })}`;

  let signature: string;
  try {
    signature = createSign("RSA-SHA256").update(unsigned).sign(creds.privateKey).toString("base64url");
  } catch {
    throw new Ga4Error("The service account private key could not be read.");
  }

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !body.access_token) {
    throw new Ga4Error(body.error_description || body.error || `Token request failed (${res.status})`);
  }
  cachedToken = {
    value: body.access_token,
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
  };
  return cachedToken.value;
}

async function callApi<T>(creds: Ga4Credentials, method: string, body: unknown): Promise<T> {
  const token = await accessToken(creds);
  const res = await fetch(`${API_URL}/properties/${creds.propertyId}:${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) {
    throw new Ga4Error(json.error?.message || `Google Analytics request failed (${res.status})`);
  }
  return json;
}

export interface Ga4ReportRequest {
  dimensions?: string[];
  metrics: string[];
  /** Order by one metric (descending by default) or one dimension (ascending). */
  orderBy?: { metric: string; desc?: boolean } | { dimension: string; desc?: boolean };
  limit?: number;
}

export interface Ga4Row {
  dimensions: string[];
  metrics: number[];
}

interface RawReport {
  rows?: { dimensionValues?: { value?: string }[]; metricValues?: { value?: string }[] }[];
}

const toRows = (report: RawReport | undefined): Ga4Row[] =>
  (report?.rows ?? []).map((row) => ({
    dimensions: (row.dimensionValues ?? []).map((d) => d.value ?? ""),
    metrics: (row.metricValues ?? []).map((m) => Number(m.value) || 0),
  }));

/**
 * Runs the reports over one date range and returns their rows in the order
 * asked. Dates are YYYY-MM-DD or GA's relative forms ("28daysAgo", "today").
 */
export async function runGa4Reports(
  range: { from: string; to: string },
  requests: Ga4ReportRequest[]
): Promise<Ga4Row[][]> {
  const creds = ga4Credentials();
  if (!creds) throw new Ga4Error("Google Analytics is not configured.");

  const batches: Ga4ReportRequest[][] = [];
  for (let i = 0; i < requests.length; i += BATCH_SIZE) batches.push(requests.slice(i, i + BATCH_SIZE));

  const results = await Promise.all(
    batches.map((batch) =>
      callApi<{ reports?: RawReport[] }>(creds, "batchRunReports", {
        requests: batch.map((r) => ({
          dateRanges: [{ startDate: range.from, endDate: range.to }],
          dimensions: r.dimensions?.map((name) => ({ name })),
          metrics: r.metrics.map((name) => ({ name })),
          orderBys: r.orderBy
            ? [
                "metric" in r.orderBy
                  ? { metric: { metricName: r.orderBy.metric }, desc: r.orderBy.desc ?? true }
                  : { dimension: { dimensionName: r.orderBy.dimension }, desc: r.orderBy.desc ?? false },
              ]
            : undefined,
          limit: r.limit,
        })),
      })
    )
  );
  return results.flatMap((result, i) => batches[i].map((_, j) => toRows(result.reports?.[j])));
}

/** The last 30 minutes, from GA's realtime report. */
export async function runGa4Realtime(metrics: string[], dimensions: string[] = []): Promise<Ga4Row[]> {
  const creds = ga4Credentials();
  if (!creds) throw new Ga4Error("Google Analytics is not configured.");
  const report = await callApi<RawReport>(creds, "runRealtimeReport", {
    metrics: metrics.map((name) => ({ name })),
    dimensions: dimensions.map((name) => ({ name })),
  });
  return toRows(report);
}
