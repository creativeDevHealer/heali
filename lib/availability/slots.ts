/**
 * Slot arithmetic for bookings that last a real length of time.
 *
 * Bookings used to be compared by their start time alone, which only works
 * while every session is the same length and starts on the same half-hour
 * grid. With per-treatment durations (Terms §4), a 90-minute session at 10:00
 * blocks 10:30 and 11:00 too, and a session must also end before the
 * therapist's day does. Everything here works on minutes since midnight, in
 * the same Israel wall-clock the stored "HH:MM" values use.
 *
 * Plain functions with no server imports — the server validates with them and
 * nothing stops the UI from doing the same.
 */

/** New sessions are offered every half hour, as before durations existed. */
export const SLOT_STEP_MINUTES = 30;

/** A half-open range [start, end) in minutes since midnight. */
export interface MinuteRange {
  start: number;
  end: number;
}

/** "HH:MM" (or "HH:MM:SS") to minutes since midnight. NaN when malformed. */
export function toMinutes(time: string): number {
  const match = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  if (!match) return NaN;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Minutes since midnight back to a zero-padded "HH:MM". */
export function toTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function rangesOverlap(a: MinuteRange, b: MinuteRange): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * Join overlapping or touching ranges. A therapist who saved 09:00–12:00 and
 * 12:00–14:00 as two rows is available from 9 to 2, so an hour-long session at
 * 11:30 fits even though it crosses from one row into the next.
 */
export function mergeRanges(ranges: readonly MinuteRange[]): MinuteRange[] {
  const sorted = ranges
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start)
    .map((r) => ({ ...r }))
    .sort((a, b) => a.start - b.start);
  const merged: MinuteRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push(range);
  }
  return merged;
}

/**
 * Every start time the therapist's availability allows for a session of this
 * length: each half hour from the start of a window, as long as the whole
 * session ends inside it. Conflicts are filtered separately.
 */
export function sessionStarts(
  windows: readonly MinuteRange[],
  durationMinutes: number,
  step: number = SLOT_STEP_MINUTES
): number[] {
  const starts: number[] = [];
  for (const window of mergeRanges(windows)) {
    for (let start = window.start; start + durationMinutes <= window.end; start += step) {
      starts.push(start);
    }
  }
  return starts;
}
