"use server";

import { createClient } from "@/lib/supabase/server";
import { inngest } from "@/lib/inngest/client";
import { getTranslations } from "next-intl/server";

interface AttendanceResult {
  success: boolean;
  error?: string;
  practitionerName?: string;
}

export async function confirmAttendance(qrCode: string): Promise<AttendanceResult> {
  const t = await getTranslations("actionErrors");
  const tScan = await getTranslations("surveyScan");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) return { success: false, error: t("signInToConfirmAttendance") };

  // Find practitioner by QR code URL
  const { data: practitioner } = await supabase
    .from("practitioner_profiles")
    .select("id, qr_code_url, display_name")
    .eq("qr_code_url", qrCode)
    .single();

  if (!practitioner) {
    return { success: false, error: t("invalidQrCode") };
  }

  // Only allow completing a booking on/after its scheduled date — never a
  // future appointment (prevents a patient self-completing early to unlock the
  // review flow). Pick the most recent eligible confirmed booking.
  const today = new Date().toISOString().split("T")[0];

  const { data: booking } = await supabase
    .from("bookings")
    .select("id, scheduled_date, scheduled_time")
    .eq("patient_id", user.id)
    .eq("practitioner_id", practitioner.id)
    .eq("status", "confirmed")
    .lte("scheduled_date", today)
    .order("scheduled_date", { ascending: false })
    .order("scheduled_time", { ascending: false })
    .limit(1)
    .single();

  if (!booking) {
    return { success: false, error: t("noConfirmedBookingWithPractitioner") };
  }

  // Mark as completed
  const { error: updateError } = await supabase
    .from("bookings")
    .update({
      status: "completed",
      qr_scanned_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", booking.id);

  if (updateError) {
    return { success: false, error: tScan("scanConfirmError") };
  }

  // Emit the event Inngest listens for — schedules the survey email 2h
  // from now. No-op locally without INNGEST_EVENT_KEY.
  try {
    await inngest.send({
      name: "booking/qr.scanned",
      data: { bookingId: booking.id },
    });
  } catch (err) {
    console.error("[scan] inngest send failed:", err);
  }

  return { success: true, practitionerName: (practitioner.display_name as string) ?? "" };
}
