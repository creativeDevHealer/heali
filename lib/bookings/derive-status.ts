import type { ComponentProps } from "react";
import type { StatusBadge } from "@/components/shared/status-badge";

export type DisplayBookingStatus = ComponentProps<typeof StatusBadge>["status"];

/**
 * Map a stored booking row onto the five statuses therapist notes #33 (and #76
 * for admin) ask to see: Pending / Confirmed / Completed / Verified / Cancelled.
 *
 * "Verified" has no enum value of its own — it's a session whose QR the patient
 * scanned. Deriving it in one place keeps the therapist dashboard, My Patients
 * and the admin treatments list from drifting into three different definitions,
 * which matters because only QR-verified sessions are payable (#58).
 */
export function deriveBookingStatus(booking: {
  status: string;
  qrScannedAt?: string | null;
}): DisplayBookingStatus {
  if (booking.qrScannedAt) return "verified";
  // Both pre-approval states read as "waiting on the therapist" to a human.
  if (booking.status === "pending_practitioner_approval") return "pending_approval";
  return booking.status as DisplayBookingStatus;
}
