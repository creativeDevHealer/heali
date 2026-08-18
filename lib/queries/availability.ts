import "server-only";

import type { AvailabilityWindow } from "./availability-window";

export type { AvailabilityWindow };

const HORIZON_DAYS = 14; // far enough ahead for "next week" to be reachable

const toDateStr = (d: Date) => d.toISOString().split("T")[0];

/**
 * Resolve the soonest availability window for each practitioner id.
 *
 * Two queries regardless of how many practitioners are passed: their working
 * weekdays, and any blocked dates inside the horizon. We then walk forward day
 * by day and take the first workday that isn't blocked.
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

  const [availRes, blockRes] = await Promise.all([
    supabase
      .from("practitioner_availability")
      .select("practitioner_id, weekday")
      .in("practitioner_id", practitionerIds),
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

  const blocks = new Map<string, Set<string>>();
  for (const row of (blockRes.data ?? []) as {
    practitioner_id: string;
    blocked_date: string;
  }[]) {
    const set = blocks.get(row.practitioner_id) ?? new Set<string>();
    set.add(row.blocked_date);
    blocks.set(row.practitioner_id, set);
  }

  for (const [practitionerId, workdays] of weekdays) {
    const blockedDates = blocks.get(practitionerId) ?? new Set<string>();
    for (let offset = 0; offset < HORIZON_DAYS; offset++) {
      const date = new Date(today);
      date.setDate(date.getDate() + offset);
      if (!workdays.has(date.getDay())) continue;
      if (blockedDates.has(toDateStr(date))) continue;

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
