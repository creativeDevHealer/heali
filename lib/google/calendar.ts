/**
 * Google Calendar sync for therapists — therapist note #35.
 *
 * "Add a Google Calendar sync option to the screen — so the therapist's
 *  availability updates automatically based on their personal calendar."
 *
 * Scope is deliberately the narrowest one that does the job:
 * `calendar.freebusy` returns only *when* the therapist is busy — no titles,
 * no attendees, no descriptions. Patients end up seeing which half-hours are
 * unavailable and nothing about the therapist's private life, and the consent
 * screen says exactly that.
 *
 * Everything is guarded by `isGoogleCalendarEnabled()`. With no client id and
 * secret configured the availability page shows the feature as unavailable
 * rather than offering a button that dead-ends at Google.
 */

const OAUTH_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const FREEBUSY_URL = "https://www.googleapis.com/calendar/v3/freeBusy";
const USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";

/**
 * Busy times in, Heali bookings out, plus the address of the account linked.
 *
 * `calendar.events` was added for the second direction (client request,
 * 2026-09): confirmed bookings are written to the therapist's calendar
 * (lib/google/events.ts). Reading stays on free/busy only, so Heali still
 * never sees the titles or attendees of the therapist's own events.
 */
const SCOPES = [
  "https://www.googleapis.com/auth/calendar.freebusy",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/userinfo.email",
];

/**
 * Every wall-clock time in this app is Israel local time — the availability
 * rows, the booking times, the calendar grid. Google hands back UTC instants,
 * so this is the zone they are converted through, exactly once, at sync time.
 */
export const APP_TIME_ZONE = "Asia/Jerusalem";

/**
 * Cookie holding the OAuth `state` nonce between /connect and /callback.
 *
 * Lives here rather than in the route file because Next validates the exports
 * of a route module and an extra named export is not part of that contract.
 */
export const OAUTH_STATE_COOKIE = "heali_gcal_state";

export function isGoogleCalendarEnabled(): boolean {
  return Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
}

function requireConfig() {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error(
      "Google Calendar is enabled but missing env vars (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET)"
    );
  }
  return { clientId, clientSecret };
}

/** The redirect Google sends the therapist back to. Must match the console entry exactly. */
export function calendarRedirectUri(): string {
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  return `${base.replace(/\/$/, "")}/api/google-calendar/callback`;
}

export function buildConsentUrl(state: string): string {
  const { clientId } = requireConfig();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: calendarRedirectUri(),
    response_type: "code",
    scope: SCOPES.join(" "),
    // offline + consent is what actually yields a refresh token. Without
    // prompt=consent, a therapist who re-links gets an access token only and
    // sync dies an hour later.
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${OAUTH_AUTH_URL}?${params}`;
}

export interface GoogleTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

async function postToken(body: Record<string, string>): Promise<GoogleTokens | null> {
  try {
    const response = await fetch(OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body),
    });
    const json = (await response.json()) as TokenResponse;

    if (!response.ok || !json.access_token) {
      console.error("[google-calendar] token exchange failed:", json.error, json.error_description);
      return null;
    }

    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? null,
      // A minute of headroom, so a token that is about to lapse is refreshed
      // rather than used for a call that then 401s.
      expiresAt: new Date(Date.now() + ((json.expires_in ?? 3600) - 60) * 1000),
    };
  } catch (err) {
    console.error("[google-calendar] token request threw:", err);
    return null;
  }
}

export async function exchangeCodeForTokens(code: string): Promise<GoogleTokens | null> {
  const { clientId, clientSecret } = requireConfig();
  return postToken({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: calendarRedirectUri(),
    grant_type: "authorization_code",
  });
}

export async function refreshAccessToken(refreshToken: string): Promise<GoogleTokens | null> {
  const { clientId, clientSecret } = requireConfig();
  const tokens = await postToken({
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "refresh_token",
  });
  // A refresh response has no refresh_token of its own — the existing one
  // stays valid, so it is carried forward rather than nulled out.
  return tokens ? { ...tokens, refreshToken: tokens.refreshToken ?? refreshToken } : null;
}

/** The address of the linked account, for display. Never used as an identifier. */
export async function fetchAccountEmail(accessToken: string): Promise<string | null> {
  try {
    const response = await fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { email?: string };
    return json.email ?? null;
  } catch {
    return null;
  }
}

export interface BusyInterval {
  /** UTC instants, exactly as Google returns them. */
  start: string;
  end: string;
}

/**
 * When the therapist is busy between two instants.
 *
 * Returns null on failure — distinct from an empty array, which legitimately
 * means "free all week". Callers must not treat a failed sync as a free
 * calendar, or a revoked grant would quietly open up every slot.
 */
export async function fetchBusyIntervals(
  accessToken: string,
  timeMin: Date,
  timeMax: Date,
  calendarIds: string[] = []
): Promise<BusyInterval[] | null> {
  const items = (calendarIds.length > 0 ? calendarIds : ["primary"]).map((id) => ({ id }));

  try {
    const response = await fetch(FREEBUSY_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        timeZone: APP_TIME_ZONE,
        items,
      }),
      cache: "no-store",
    });

    if (!response.ok) {
      console.error("[google-calendar] freeBusy failed:", response.status, await response.text());
      return null;
    }

    const json = (await response.json()) as {
      calendars?: Record<string, { busy?: BusyInterval[]; errors?: { reason: string }[] }>;
    };

    const intervals: BusyInterval[] = [];
    for (const calendar of Object.values(json.calendars ?? {})) {
      if (calendar.errors?.length) {
        // One unreadable calendar (deleted, permission dropped) should not
        // discard the others, but it is worth knowing about.
        console.error("[google-calendar] calendar errors:", calendar.errors);
        continue;
      }
      intervals.push(...(calendar.busy ?? []));
    }
    return intervals;
  } catch (err) {
    console.error("[google-calendar] freeBusy threw:", err);
    return null;
  }
}

export interface LocalBusyWindow {
  busyDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
}

/** An instant as { date, HH:MM } in Israel local time. */
function toLocalParts(instant: Date): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(instant);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  // "24" shows up at midnight in some ICU versions; normalise it to 0.
  const hour = Number(get("hour")) % 24;
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: hour * 60 + Number(get("minute")),
  };
}

function hhmm(minutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, minutes));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Turn UTC busy instants into the wall-clock rows the booking page compares
 * against, splitting anything that crosses midnight into one row per day.
 *
 * A multi-day event (a week's holiday) becomes a full-day row for each day it
 * covers, which is what makes it block the whole day's slots.
 */
export function toLocalBusyWindows(intervals: BusyInterval[]): LocalBusyWindow[] {
  const windows: LocalBusyWindow[] = [];

  for (const interval of intervals) {
    const start = new Date(interval.start);
    const end = new Date(interval.end);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) continue;

    const from = toLocalParts(start);
    const to = toLocalParts(end);

    if (from.date === to.date) {
      windows.push({
        busyDate: from.date,
        startTime: hhmm(from.minutes),
        endTime: hhmm(to.minutes),
      });
      continue;
    }

    // First day runs to midnight, whole days in between, last day from midnight.
    windows.push({ busyDate: from.date, startTime: hhmm(from.minutes), endTime: "24:00" });
    // 366 days is a hard stop for a pathological event; the sync horizon is
    // far shorter, so this only guards against corrupt input.
    for (let day = addDays(from.date, 1), guard = 0; day < to.date && guard < 366; day = addDays(day, 1), guard++) {
      windows.push({ busyDate: day, startTime: "00:00", endTime: "24:00" });
    }
    if (to.minutes > 0) {
      windows.push({ busyDate: to.date, startTime: "00:00", endTime: hhmm(to.minutes) });
    }
  }

  return windows;
}
