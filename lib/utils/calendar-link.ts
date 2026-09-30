import { DEFAULT_SESSION_MINUTES } from "@/lib/availability/duration";

/** Every booking time is Israel wall-clock time (see lib/availability/app-time). */
const BOOKING_TIME_ZONE = "Asia/Jerusalem";

/** "YYYYMMDDTHHMM00" for a wall-clock date + minutes, rolling past midnight. */
function calendarStamp(date: string, minutesFromMidnight: number): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + Math.floor(minutesFromMidnight / (24 * 60)));
  const inDay = minutesFromMidnight % (24 * 60);
  const hh = String(Math.floor(inDay / 60)).padStart(2, "0");
  const mm = String(inDay % 60).padStart(2, "0");
  return `${day.toISOString().slice(0, 10).replace(/-/g, "")}T${hh}${mm}00`;
}

/**
 * Generate a Google Calendar "Add Event" deep-link URL.
 *
 * Pass the booking's own length (Terms §4); without one the event lasts the
 * standard 55-minute session. The times are pinned to Israel time, so a
 * patient whose calendar is set to another zone still gets the right hour.
 */
export function generateGoogleCalendarLink(params: {
  title: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  durationMinutes?: number;
  location?: string;
  description?: string;
}): string {
  const {
    title,
    date,
    time,
    durationMinutes = DEFAULT_SESSION_MINUTES,
    location,
    description,
  } = params;

  const [hour, min] = time.split(":").map(Number);
  const startMinutes = hour * 60 + min;
  const startDate = calendarStamp(date, startMinutes);
  // Computed as a date too, so a late session doesn't end at "25:00".
  const endDate = calendarStamp(date, startMinutes + durationMinutes);

  const url = new URL("https://calendar.google.com/calendar/render");
  url.searchParams.set("action", "TEMPLATE");
  url.searchParams.set("text", title);
  url.searchParams.set("dates", `${startDate}/${endDate}`);
  url.searchParams.set("ctz", BOOKING_TIME_ZONE);
  if (location) url.searchParams.set("location", location);
  if (description) url.searchParams.set("details", description);

  return url.toString();
}

/**
 * Generate a Waze deep-link URL for navigation.
 */
export function generateWazeLink(address: string): string {
  return `https://waze.com/ul?q=${encodeURIComponent(address)}&navigate=yes`;
}

/**
 * Where a session with this therapist takes place, for Waze and the calendar —
 * PRD §9.4. The clinic address they registered, not just its city.
 *
 * Registration stores a clinic as "city - street" (formatClinicAddress in
 * lib/maps/clinic-locations.ts); navigation apps find "street, city" far more
 * reliably, so it is turned round. A booking doesn't record which of several
 * clinics it is at — the booking page offers no choice — so the first one is
 * the therapist's clinic. Without any address, the city.
 */
export function clinicLocation(profile: {
  clinic_addresses?: unknown;
  city?: unknown;
}): string {
  const addresses = Array.isArray(profile.clinic_addresses)
    ? (profile.clinic_addresses as unknown[]).filter(
        (a): a is string => typeof a === "string" && a.trim() !== ""
      )
    : [];
  const first = addresses[0]?.trim();
  if (first) {
    // The separator is the spaced hyphen; a city name may contain a bare one.
    const separator = first.indexOf(" - ");
    if (separator === -1) return first;
    const city = first.slice(0, separator).trim();
    const street = first.slice(separator + 3).trim();
    return street ? `${street}, ${city}` : city;
  }
  return typeof profile.city === "string" ? profile.city.trim() : "";
}
