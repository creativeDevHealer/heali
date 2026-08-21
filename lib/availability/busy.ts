/**
 * Busy-window helpers — therapist note #35.
 *
 * Kept out of the `"use server"` action modules on purpose: those may only
 * export async functions, and this is a plain predicate both the server and
 * the booking UI need.
 */

export interface BusyWindow {
  /** Wall-clock "HH:MM", inclusive. */
  startTime: string;
  /** Wall-clock "HH:MM", exclusive — a window ending 10:00 leaves 10:00 free. */
  endTime: string;
}

/**
 * Whether a half-hour slot falls inside any window the therapist's own
 * calendar reports as busy.
 *
 * Both sides are wall-clock strings in the same zone, which is why a plain
 * lexical comparison is correct here: "09:30" < "10:00" holds for every
 * zero-padded HH:MM. The conversion out of Google's UTC instants happened
 * once, at sync time.
 */
export function isSlotBusy(windows: readonly BusyWindow[], time: string): boolean {
  return windows.some((w) => time >= w.startTime && time < w.endTime);
}
