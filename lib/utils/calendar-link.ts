import { DEFAULT_SESSION_MINUTES } from "@/lib/availability/duration";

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
 * standard 55-minute session.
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
