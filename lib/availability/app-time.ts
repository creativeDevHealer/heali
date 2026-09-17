import { APP_TIME_ZONE } from "@/lib/google/calendar";

/**
 * Booking dates and times are Israel wall-clock values ("2026-09-20", "10:00"),
 * but the server runs in UTC. Comparing them against `new Date().getHours()`
 * is off by two to three hours, which let patients book a slot that had
 * already passed. Every "is this in the past" check goes through here.
 */

function wallClockParts(instant: Date): Record<string, string> {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: APP_TIME_ZONE,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value])
  );
}

/** Today's date (YYYY-MM-DD) and minutes since midnight, in Israel. */
export function appNow(): { date: string; minutes: number } {
  const p = wallClockParts(new Date());
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

/** True once an Israel date + HH:MM slot has started (or its day has ended). */
export function isPastSlot(date: string, time: string): boolean {
  const now = appNow();
  if (date !== now.date) return date < now.date;
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute <= now.minutes;
}

/** The UTC instant (ms) of an Israel wall-clock date + HH:MM. DST-correct. */
export function israelWallClockToUtc(date: string, time: string): number {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  // Malformed input — formatting an invalid Date would throw.
  if (Number.isNaN(asUtc)) return NaN;
  const p = wallClockParts(new Date(asUtc));
  const wallClock = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute)
  );
  return asUtc - (wallClock - asUtc);
}
