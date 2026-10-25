import "server-only";

import { isMissingTableError } from "@/lib/supabase/schema-errors";
import type { AvailabilityWindow } from "./availability-window";

export type { AvailabilityWindow };

const HORIZON_DAYS = 14; // far enough ahead for "next week" to be reachable

const toDateStr = (d: Date) => d.toISOString().split("T")[0];

/**
 * Resolve the soonest availability window for each practitioner id.
 *
 * Three queries regardless of how many practitioners are passed: their working
 * weekdays, the dates they opened hours on inside the horizon, and any blocked
 * dates inside it. We then walk forward day by day and take the first workday
 * that isn't blocked.
 */
export async function fetchAvailabilityWindows(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  practitionerIds: string[]
): Promise<Map<string, AvailabilityWindow>> {
  const result = new Map<string, AvailabilityWindow>();
  if (practitionerIds.length === 0) return result;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const horizonEnd = new Date(today);
  horizonEnd.setDate(horizonEnd.getDate() + HORIZON_DAYS);

  const [availRes, datedRes, blockRes] = await Promise.all([
    supabase
      .from("practitioner_availability")
      .select("practitioner_id, weekday")
      .in("practitioner_id", practitionerIds),
    // Client notes 2026-10-25 — hours opened on one date count as a workday
    // too, so a therapist who only works "this Thursday" still shows up.
    supabase
      .from("practitioner_date_availability")
      .select("practitioner_id, date")
      .in("practitioner_id", practitionerIds)
      .gte("date", toDateStr(today))
      .lte("date", toDateStr(horizonEnd)),
    supabase
      .from("availability_blocks")
      .select("practitioner_id, blocked_date")
      .in("practitioner_id", practitionerIds)
      .gte("blocked_date", toDateStr(today))
      .lte("blocked_date", toDateStr(horizonEnd)),
  ]);

  const weekdays = new Map<string, Set<number>>();
  for (const row of (availRes.data ?? []) as { practitioner_id: string; weekday: number }[]) {
    const set = weekdays.get(row.practitioner_id) ?? new Set<number>();
    set.add(row.weekday);
    weekdays.set(row.practitioner_id, set);
  }

  // Before 2026-10-date-availability.sql runs the table is missing and this
  // is weekly-only, as it always was (isMissingTableError); a badge is a hint,
  // so any other failure reading it degrades the same way.
  if (datedRes.error && !isMissingTableError(datedRes.error)) {
    console.error("[availability] reading date-specific hours failed:", datedRes.error);
  }
  const datedDays = new Map<string, Set<string>>();
  for (const row of (datedRes.error ? [] : (datedRes.data ?? [])) as {
    practitioner_id: string;
    date: string;
  }[]) {
    const set = datedDays.get(row.practitioner_id) ?? new Set<string>();
    set.add(row.date);
    datedDays.set(row.practitioner_id, set);
  }

  const blocks = new Map<string, Set<string>>();
  for (const row of (blockRes.data ?? []) as {
    practitioner_id: string;
    blocked_date: string;
  }[]) {
    const set = blocks.get(row.practitioner_id) ?? new Set<string>();
    set.add(row.blocked_date);
    blocks.set(row.practitioner_id, set);
  }

  const practitionersWithHours = new Set([...weekdays.keys(), ...datedDays.keys()]);
  for (const practitionerId of practitionersWithHours) {
    const workdays = weekdays.get(practitionerId) ?? new Set<number>();
    const openDates = datedDays.get(practitionerId) ?? new Set<string>();
    const blockedDates = blocks.get(practitionerId) ?? new Set<string>();
    for (let offset = 0; offset < HORIZON_DAYS; offset++) {
      const date = new Date(today);
      date.setDate(date.getDate() + offset);
      const dateStr = toDateStr(date);
      if (!workdays.has(date.getDay()) && !openDates.has(dateStr)) continue;
      if (blockedDates.has(dateStr)) continue;

      result.set(
        practitionerId,
        offset === 0
          ? "today"
          : offset === 1
            ? "tomorrow"
            : offset <= 6
              ? "this_week"
              : "next_week"
      );
      break; // walking forward means the first hit is the soonest
    }
  }

  return result;
}
