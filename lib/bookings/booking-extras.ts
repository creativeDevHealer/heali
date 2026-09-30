import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { sessionMinutes } from "@/lib/availability/duration";
import type { BookingMinor } from "./minor";

export interface BookingExtras {
  /** Terms §4 — the length snapshotted when the booking was made. */
  durationMinutes: number;
  /** Terms §4 — set when the account holder booked for a minor. */
  minor: BookingMinor | null;
}

/**
 * Session length and minor details for bookings the caller has already scoped
 * to the viewer (e.g. the therapist's own list).
 *
 * A separate read rather than extra columns in each list query: those lists
 * belong to several screens, and a failure here only drops the extra details
 * instead of emptying the list.
 */
export async function fetchBookingExtras(
  bookingIds: string[]
): Promise<Map<string, BookingExtras>> {
  const extras = new Map<string, BookingExtras>();
  if (bookingIds.length === 0) return extras;

  const { data, error } = await createAdminClient()
    .from("bookings")
    .select("id, duration_minutes, for_minor, minor_name, minor_age, guardian_name")
    .in("id", bookingIds);
  if (error) {
    console.error("[booking-extras] read failed:", error);
    return extras;
  }

  for (const row of data ?? []) {
    extras.set(row.id as string, {
      durationMinutes: sessionMinutes(row.duration_minutes),
      minor: row.for_minor
        ? {
            name: (row.minor_name as string) ?? "",
            age: Number(row.minor_age),
            guardianName: (row.guardian_name as string) ?? "",
          }
        : null,
    });
  }
  return extras;
}
