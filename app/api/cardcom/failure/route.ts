import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { failOrgSession, isOrgPaymentRef } from "@/lib/payments/org-payments";

/**
 * CardCom redirects the payer here when the Low Profile session fails or they
 * bail out. An organisation's session goes back to where it started, marked
 * failed; a patient booking is marked payment-failed so the practitioner
 * doesn't think it's pending and the slot reopens.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const ref = url.searchParams.get("ref") ?? url.searchParams.get("ReturnValue");

  if (isOrgPaymentRef(ref)) {
    return NextResponse.redirect(new URL(await failOrgSession(ref), request.url));
  }

  const bookingId = url.searchParams.get("ReturnValue");
  // Deliberately NOT translated. This is diagnostic data written to
  // bookings.payment_failure_reason and never rendered — nothing in the app
  // reads the column back. Its usual value is CardCom's own untranslated
  // "Description" text, so localising only the fallback would leave the column
  // mixed-language for no reader's benefit. What the patient sees is the
  // `?payment=failed` banner on /my-treatments, which is localised there.
  const reason = url.searchParams.get("Description") ?? "תשלום לא הושלם";

  if (bookingId) {
    const admin = createAdminClient();
    await admin
      .from("bookings")
      .update({
        payment_status: "failed",
        payment_failure_reason: reason,
        status: "canceled",
        updated_at: new Date().toISOString(),
      })
      .eq("id", bookingId)
      // Only a still-pending (never-tokenized) booking may be failed here.
      // Prevents an unauthenticated GET from canceling a charged/confirmed
      // booking by guessing its id.
      .eq("payment_status", "pending");
  }

  return NextResponse.redirect(new URL(`/my-treatments?payment=failed`, request.url));
}
