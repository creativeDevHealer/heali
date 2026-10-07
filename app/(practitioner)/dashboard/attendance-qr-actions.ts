"use server";

import QRCode from "qrcode";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
import { publicSiteUrl } from "@/lib/site-url";
import { QR_STYLE } from "@/lib/qr/practitioner-qr";

/**
 * The code a therapist shows at the end of a session — client, 2026-10-06.
 *
 * One per appointment rather than the one printed card per therapist: the
 * patient confirms without signing in, so the appointment has to be named by
 * the code itself. The token is minted on first display and cleared the moment
 * it is used (app/(public)/attend/[token]/actions.ts).
 */
export async function fetchAttendanceQr(bookingId: string): Promise<{
  success: boolean;
  error?: string;
  url?: string;
  image?: string;
}> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!profile) return { success: false, error: t("practitionerProfileNotFound") };

  const admin = createAdminClient();
  // Scoped to this therapist's own confirmed booking: a code for someone
  // else's session would close a session they were never at.
  const { data: booking } = await admin
    .from("bookings")
    .select("id, status, attendance_token")
    .eq("id", bookingId)
    .eq("practitioner_id", profile.id)
    .maybeSingle();

  if (!booking) return { success: false, error: t("unauthorized") };
  if (booking.status !== "confirmed") {
    return { success: false, error: t("onlyPendingBookingsApprovable") };
  }

  let token = (booking.attendance_token as string | null) ?? null;
  if (!token) {
    token = crypto.randomUUID();
    const { error } = await admin
      .from("bookings")
      .update({ attendance_token: token })
      .eq("id", booking.id)
      .is("attendance_token", null);
    if (error) {
      console.error("[attendance-qr] token write failed:", error);
      return { success: false, error: t("attendanceQrFailed") };
    }
  }

  const url = `${publicSiteUrl()}/attend/${encodeURIComponent(token)}`;
  const image = await QRCode.toDataURL(url, { ...QR_STYLE, width: 320 });
  return { success: true, url, image };
}
