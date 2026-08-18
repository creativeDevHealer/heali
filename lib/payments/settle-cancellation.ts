import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCardcomEnabled, refundTransaction } from "./cardcom";

/**
 * Return a cancelled booking's money, and report where it went.
 *
 * Shared by the patient's own cancellation and the admin one so the two can't
 * drift — they already had subtly different rules once, and the difference was
 * a patient who got neither a refund nor a credit.
 *
 * Call this only AFTER the booking has been claimed — that is, after a
 * conditional update to `canceled` returned a row. The claim is what makes this
 * exactly-once; nothing here is idempotent on its own.
 *
 * Two rules:
 *
 *   - Whether money moves depends on the payment status alone. A booking marked
 *     charged has taken the patient's money whether or not a card transaction
 *     was recorded against it — with CardCom off, or after a bank transfer was
 *     reconciled by hand, there is nothing to reverse and the patient is still
 *     out of pocket.
 *   - A failed card refund falls back to wallet credit rather than failing the
 *     cancellation. The booking is already cancelled by this point, so the only
 *     alternative is leaving the patient charged for a session that will not
 *     happen. Credit is worse than a card refund and far better than nothing.
 */
export async function settleCanceledBooking(args: {
  bookingId: string;
  patientId: string;
  /** The stored numeric, passed through to the credits row unchanged. */
  priceAtBooking: unknown;
  amount: number;
  transactionId: string | null;
  wasCharged: boolean;
  currentPaymentStatus: string;
}): Promise<string> {
  const {
    bookingId,
    patientId,
    priceAtBooking,
    amount,
    transactionId,
    wasCharged,
    currentPaymentStatus,
  } = args;

  const admin = createAdminClient();

  if (!wasCharged) {
    // Nothing was taken, so nothing goes back and the status stands.
    return currentPaymentStatus;
  }

  if (transactionId && isCardcomEnabled()) {
    const refund = await refundTransaction({ transactionId, amount });
    if (refund.success) {
      await admin
        .from("bookings")
        .update({ payment_status: "refunded", updated_at: new Date().toISOString() })
        .eq("id", bookingId);
      return "refunded";
    }
    console.error("[settleCanceledBooking] card refund failed, crediting wallet:", refund.error);
  }

  const { error } = await admin.from("credits").insert({
    patient_id: patientId,
    amount: priceAtBooking,
    source_booking_id: bookingId,
    status: "active",
  });

  if (error) {
    // The booking is cancelled and the money is still with us. Leaving the
    // payment status as `charged` is deliberate: it is the honest record, it
    // makes the booking findable in the admin transactions list by its unpaid
    // status, and an admin can settle it by hand. Marking it `credited` here
    // would hide a patient who is genuinely owed money.
    console.error("[settleCanceledBooking] credit insert failed:", error, { bookingId });
    return currentPaymentStatus;
  }

  await admin
    .from("bookings")
    .update({ payment_status: "credited", updated_at: new Date().toISOString() })
    .eq("id", bookingId);
  return "credited";
}
