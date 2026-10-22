import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCardcomEnabled, refundTransaction } from "./cardcom";
import { appliedCreditPartsOf, restoreCreditParts } from "@/lib/credits/expiry";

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
 *
 * A package-paid session is settled first and separately: it never had money
 * attached (`payment_status` is "paid", not "charged"), so the money rules
 * above skip it entirely. #51 — "paid by package → session returns to package".
 */
export async function settleCanceledBooking(args: {
  bookingId: string;
  patientId: string;
  /** Set when the booking was paid out of a package — #51. */
  patientPackageId?: string | null;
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
    patientPackageId,
    priceAtBooking,
    amount,
    transactionId,
    wasCharged,
    currentPaymentStatus,
  } = args;

  const admin = createAdminClient();

  // #51 — hand the session back before touching money. A package booking is
  // recorded as "paid" rather than "charged", so without this it fell through
  // every branch below and the session was simply lost.
  //
  // Incremented by reading and writing rather than a raw SQL `+ 1` because the
  // Supabase client has no atomic increment; the caller has already claimed the
  // booking, so this runs exactly once per cancellation and cannot double-credit.
  if (patientPackageId) {
    // `*` so this still reads before the packages migration adds canceled_at.
    const { data: pkg } = await admin
      .from("patient_packages")
      .select("*")
      .eq("id", patientPackageId)
      .maybeSingle();

    // Terms §9 — a package cancelled and refunded is closed; a session can't
    // come back into it.
    if (pkg && !pkg.canceled_at) {
      const restored = Math.min(
        Number(pkg.remaining_sessions) + 1,
        Number(pkg.total_sessions)
      );
      const { error: restoreError } = await admin
        .from("patient_packages")
        .update({ remaining_sessions: restored })
        .eq("id", patientPackageId);
      if (restoreError) {
        console.error("[settleCanceledBooking] session restore failed:", restoreError, { bookingId });
      }
    }
  }

  // Wallet credit the patient put towards the booking comes back as credit.
  // `price_at_booking` is stored after credit, so the money rules below only
  // ever return the part paid by card; before `applied_credit_amount` existed a
  // cancelled or lapsed request silently kept the credit it had used.
  //
  // Client notes 2026-10-20 — each part comes back with the expiry it had, so
  // cancelling never turns a two-year business benefit into credit that lasts
  // forever. A booking made before that record existed returns one undated row.
  const creditRestored = await appliedCreditOf(bookingId);
  if (creditRestored > 0) {
    const parts = (await appliedCreditPartsOf(bookingId)) ?? [
      { amount: creditRestored, expiresAt: null },
    ];
    const { error: creditError } = await restoreCreditParts({
      patientId,
      parts,
      sourceBookingId: bookingId,
    });
    if (creditError) {
      console.error("[settleCanceledBooking] applied-credit restore failed:", creditError, { bookingId });
    }
  }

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

/**
 * The wallet credit a booking consumed when it was made — 0 when none, and on
 * bookings made before `applied_credit_amount` existed (or before its migration
 * has run, when the column can't be read at all).
 *
 * Exported so a caller can tell the patient the amount that came back.
 */
export async function appliedCreditOf(bookingId: string): Promise<number> {
  const { data, error } = await createAdminClient()
    .from("bookings")
    .select("applied_credit_amount")
    .eq("id", bookingId)
    .maybeSingle();
  if (error || !data) return 0;
  const amount = Number(data.applied_credit_amount);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}
