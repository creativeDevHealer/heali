"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
import { notifyAdmins } from "@/lib/bookings/notify";
import { checkRateLimit } from "@/lib/rate-limit";

interface ActionResult {
  success: boolean;
  error?: string;
}

/** The signed-in therapist's profile, or null. Writes below use the service role. */
async function currentPractitioner(): Promise<{
  profileId: string;
  userId: string;
  name: string;
} | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await createAdminClient()
    .from("practitioner_profiles")
    .select("id, users!inner ( full_name )")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!data) return null;
  const owner = data.users as unknown as { full_name: string | null } | null;
  return { profileId: data.id as string, userId: user.id, name: owner?.full_name ?? "" };
}

/**
 * Take the certificate off one treatment type — the profile page's trash icon,
 * which used to do nothing.
 *
 * A treatment type is approved as a whole — certificate, invoices and price
 * together (#23) — so one without its certificate goes back to review (#44),
 * exactly as an edit through saveTreatmentTypes does. Until an admin approves
 * it again it is off the public profile. The file stays in storage: another
 * block may carry the same certificate (#19 allows one file for several types),
 * and admin keeps the record of what was approved.
 */
export async function removeTreatmentTypeCertificate(blockId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const practitioner = await currentPractitioner();
  if (!practitioner) return { success: false, error: t("notSignedIn") };

  const { data, error } = await createAdminClient()
    .from("practitioner_treatment_types")
    .update({ certificate_url: null, status: "pending", updated_at: new Date().toISOString() })
    .eq("id", blockId)
    // Ownership: a therapist can only touch their own blocks.
    .eq("practitioner_id", practitioner.profileId)
    .select("id");
  if (error) {
    console.error("[removeTreatmentTypeCertificate] update failed:", error);
    const tPlus = await getTranslations("practitionerPlus.profile");
    return { success: false, error: tPlus("certificateRemoveFailed") };
  }
  if (!data || data.length === 0) return { success: false, error: t("unauthorized") };
  return { success: true };
}

const MIN_REQUEST_LENGTH = 3;
const MAX_REQUEST_LENGTH = 1000;

/**
 * PRD §7.3 — after approval only the price is the therapist's to change;
 * anything else (bio, certification text, languages, contact details) is
 * "forwarded to admin". This forwards it: every admin gets the request in the
 * app with a link to the therapist's page, where the admin edit panel (#80)
 * makes the change.
 */
export async function requestProfileChange(message: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const tPlus = await getTranslations("practitionerPlus.profile");
  const practitioner = await currentPractitioner();
  if (!practitioner) return { success: false, error: t("notSignedIn") };

  const trimmed = (message ?? "").trim();
  if (trimmed.length < MIN_REQUEST_LENGTH) {
    return { success: false, error: tPlus("changeRequestTooShort") };
  }
  if (trimmed.length > MAX_REQUEST_LENGTH) {
    return { success: false, error: tPlus("changeRequestTooLong", { max: MAX_REQUEST_LENGTH }) };
  }

  // Every request lands in every admin's inbox; a stuck button shouldn't flood it.
  const limit = await checkRateLimit({
    bucket: "practitioner-change-request",
    max: 5,
    windowSeconds: 60 * 60,
    identifier: practitioner.userId,
  });
  if (!limit.success) return { success: false, error: tPlus("changeRequestRateLimited") };

  await notifyAdmins("practitioner_change_request", {
    practitionerId: practitioner.profileId,
    practitionerName: practitioner.name,
    message: trimmed,
  });
  return { success: true };
}
