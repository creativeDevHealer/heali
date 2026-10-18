import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLowProfileResult } from "@/lib/payments/cardcom";
import { notifyPractitionerBookingReady } from "@/lib/bookings/payment-ready";
import { completeOrgSession, failOrgSession, isOrgPaymentRef } from "@/lib/payments/org-payments";
import {
  completePackageSession,
  failPackageSession,
  isPackagePaymentRef,
} from "@/lib/payments/package-payments";

/**
 * CardCom redirects the payer here after a successful Low Profile session.
 *
 * An organisation's session (a gift send, or saving its card) carries a typed
 * reference in `ref` and is handled in lib/payments/org-payments.ts. Anything
 * else is a patient booking, whose `ReturnValue` is the booking id: we verify
 * with CardCom server-side, store the token on the booking, then bounce the
 * patient to their treatments.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const lowProfileId = url.searchParams.get("lowprofilecode") ?? url.searchParams.get("LowProfileId");
  const ref = url.searchParams.get("ref") ?? url.searchParams.get("ReturnValue");

  if (isOrgPaymentRef(ref)) {
    const target = lowProfileId ? await completeOrgSession(lowProfileId, ref) : await failOrgSession(ref);
    return NextResponse.redirect(new URL(target, request.url));
  }

  // A package or gift purchase (lib/payments/package-payments.ts).
  if (isPackagePaymentRef(ref)) {
    const target = lowProfileId
      ? await completePackageSession(lowProfileId, ref)
      : await failPackageSession(ref);
    return NextResponse.redirect(new URL(target, request.url));
  }

  const bookingId = url.searchParams.get("ReturnValue");
  if (!lowProfileId || !bookingId) {
    return NextResponse.redirect(new URL("/my-treatments?payment=error", request.url));
  }

  const result = await getLowProfileResult(lowProfileId);
  if (!result.success) {
    console.error("[cardcom/success] verify failed:", result.error);
    return NextResponse.redirect(new URL(`/my-treatments?payment=error&bookingId=${bookingId}`, request.url));
  }

  // Sanity check: the booking id CardCom echoed back matches what's in the URL.
  if (result.data.returnValue && result.data.returnValue !== bookingId) {
    console.error("[cardcom/success] booking id mismatch:", { url: bookingId, echoed: result.data.returnValue });
    return NextResponse.redirect(new URL("/my-treatments?payment=error", request.url));
  }

  if (!result.data.token) {
    console.error("[cardcom/success] booking token missing:", { bookingId, lowProfileId });
    return NextResponse.redirect(new URL(`/my-treatments?payment=error&bookingId=${bookingId}`, request.url));
  }

  const admin = createAdminClient();
  const { data: activated } = await admin
    .from("bookings")
    .update({
      payment_low_profile_id: lowProfileId,
      payment_token: result.data.token,
      payment_status: "tokenized",
      status: "pending_practitioner_approval",
      updated_at: new Date().toISOString(),
    })
    .eq("id", bookingId)
    // Only activate a pre-payment booking once; the webhook may have got here
    // first, and a failed/charged booking must never be clobbered.
    .eq("payment_status", "pending")
    .eq("status", "requested")
    .select("id");

  if (activated && activated.length > 0) {
    await notifyPractitionerBookingReady(bookingId);
  } else {
    await admin
      .from("bookings")
      .update({
        payment_low_profile_id: lowProfileId,
        payment_token: result.data.token,
        payment_status: "tokenized",
        updated_at: new Date().toISOString(),
      })
      .eq("id", bookingId)
      .eq("payment_status", "pending");
  }

  return NextResponse.redirect(new URL(`/my-treatments?payment=ok&bookingId=${bookingId}`, request.url));
}
