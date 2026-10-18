import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLowProfileResult } from "@/lib/payments/cardcom";
import { notifyPractitionerBookingReady } from "@/lib/bookings/payment-ready";
import { completeOrgSession, isOrgPaymentRef } from "@/lib/payments/org-payments";
import { completePackageSession, isPackagePaymentRef } from "@/lib/payments/package-payments";

/**
 * CardCom posts here async on payment completion (their "Notify URL").
 * Mirrors what /success does, but runs even if the payer closed the tab —
 * guarantees we don't lose the token or the payment.
 *
 * The payload comes as form-encoded fields. We extract LowProfileId +
 * ReturnValue, then re-verify with CardCom server-to-server so a forged
 * webhook can't poison a row.
 */
export async function POST(request: Request) {
  let lowProfileId: string | null = null;
  let returnValue: string | null = null;

  // CardCom sends application/x-www-form-urlencoded
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const body = (await request.json()) as Record<string, unknown>;
      lowProfileId = (body.LowProfileId as string | undefined) ?? null;
      returnValue = (body.ReturnValue as string | undefined) ?? null;
    } else {
      const form = await request.formData();
      lowProfileId = (form.get("LowProfileId") as string) ?? (form.get("lowprofilecode") as string) ?? null;
      returnValue = (form.get("ReturnValue") as string) ?? null;
    }
  } catch (err) {
    console.error("[cardcom/webhook] failed to parse body:", err);
    return NextResponse.json({ ok: false, error: "bad payload" }, { status: 400 });
  }

  if (!lowProfileId || !returnValue) {
    return NextResponse.json({ ok: false, error: "missing fields" }, { status: 400 });
  }

  // An organisation's gift payment or saved card — verified and recorded the
  // same way as on the redirect; whichever arrives second changes nothing.
  if (isOrgPaymentRef(returnValue)) {
    await completeOrgSession(lowProfileId, returnValue);
    return NextResponse.json({ ok: true });
  }

  // A package or gift purchase — same verification and single fulfilment.
  if (isPackagePaymentRef(returnValue)) {
    await completePackageSession(lowProfileId, returnValue);
    return NextResponse.json({ ok: true });
  }

  const bookingId = returnValue;
  const result = await getLowProfileResult(lowProfileId);
  if (!result.success) {
    console.error("[cardcom/webhook] verify failed:", result.error);
    return NextResponse.json({ ok: false, error: "verify failed" }, { status: 400 });
  }

  if (result.data.returnValue && result.data.returnValue !== bookingId) {
    console.error("[cardcom/webhook] booking id mismatch");
    return NextResponse.json({ ok: false, error: "mismatch" }, { status: 400 });
  }

  if (!result.data.token) {
    console.error("[cardcom/webhook] booking token missing");
    return NextResponse.json({ ok: false, error: "token missing" }, { status: 400 });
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
    // Only activate once; the redirect may have got here first.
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

  return NextResponse.json({ ok: true });
}
