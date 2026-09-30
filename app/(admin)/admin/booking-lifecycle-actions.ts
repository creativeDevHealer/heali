"use server";

import { requireAdmin } from "@/lib/auth/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { deriveLifecycleLabel, type LifecycleLabel } from "@/lib/bookings/lifecycle";

/**
 * The lifecycle label of each booking — expired, late cancellation, cancelled
 * by the therapist, no-show, report pending/rejected (Terms §5, §6, §10;
 * Agreement §4, §7, §8) — for the admin lists whose rows don't carry the
 * columns it is derived from (the treatments list, the transactions table).
 *
 * Returns only the bookings that have a label; a missing id means "none". One
 * read for the whole page, whatever its length.
 */
export async function fetchBookingLifecycleLabels(
  bookingIds: string[]
): Promise<Record<string, LifecycleLabel>> {
  await requireAdmin();
  const ids = [...new Set(bookingIds)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (ids.length === 0) return {};

  const admin = createAdminClient();
  const labels: Record<string, LifecycleLabel> = {};
  // In chunks: a few hundred uuids in one `in.()` filter makes a URL long
  // enough for proxies to refuse.
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await admin
      .from("bookings")
      .select("id, expired_at, late_canceled_at, practitioner_canceled_at, outcome_report, outcome_review_status")
      .in("id", ids.slice(i, i + 150));
    if (error) {
      // A missing label is a cosmetic gap; the status badge is still there.
      console.error("[fetchBookingLifecycleLabels] query failed:", error);
      return labels;
    }
    for (const b of data ?? []) {
      const label = deriveLifecycleLabel({
        expiredAt: b.expired_at as string | null,
        lateCanceledAt: b.late_canceled_at as string | null,
        practitionerCanceledAt: b.practitioner_canceled_at as string | null,
        outcomeReport: b.outcome_report as string | null,
        outcomeReviewStatus: b.outcome_review_status as string | null,
      });
      if (label) labels[b.id as string] = label;
    }
  }
  return labels;
}
