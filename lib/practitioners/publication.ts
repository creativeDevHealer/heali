import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { localeForUser } from "@/lib/email/locale";
import { practitionerProfilePublishedEmail } from "@/lib/email/practitioner-templates";
import { publicSiteUrl } from "@/lib/site-url";

/**
 * Publish an approved therapist the moment nothing holds them back any more —
 * therapist note #53, PRD §7.2.
 *
 * The publication rule, the same one admin approval and restore use: a
 * therapist is on the site when they are approved, have a profile photo, and
 * their account isn't removed (`users.is_blocked`). Approval without a photo
 * leaves `is_publicly_visible` false and tells the therapist why; until now
 * nothing ever set it back, so an approved therapist who then uploaded a photo
 * stayed invisible until an admin noticed.
 *
 * Called after every profile-photo upload. Idempotent: the update is
 * conditional on the profile still being hidden, so a double upload publishes
 * (and notifies) once. Best-effort by design — the photo is already saved, and
 * a failure here must never fail the upload.
 *
 * Returns true when this call published the profile.
 */
export async function publishPractitionerIfReady(userId: string): Promise<boolean> {
  try {
    const admin = createAdminClient();
    const [{ data: profile }, { data: user }] = await Promise.all([
      admin
        .from("practitioner_profiles")
        .select("id, verification_status, profile_photo_url, is_publicly_visible")
        .eq("user_id", userId)
        .maybeSingle(),
      admin.from("users").select("full_name, email, is_blocked").eq("id", userId).maybeSingle(),
    ]);
    if (!profile || !user) return false;
    if (profile.is_publicly_visible) return false;
    if (profile.verification_status !== "approved") return false;
    if (!profile.profile_photo_url) return false;
    if (user.is_blocked) return false;

    const { data: published, error } = await admin
      .from("practitioner_profiles")
      .update({ is_publicly_visible: true, updated_at: new Date().toISOString() })
      .eq("id", profile.id)
      .eq("verification_status", "approved")
      .eq("is_publicly_visible", false)
      .select("id");
    if (error) {
      console.error("[publishPractitionerIfReady] update failed:", error);
      return false;
    }
    if (!published || published.length === 0) return false;

    // The "not published — add a photo" alert is answered: tell them it worked,
    // in the app and by email.
    const publicProfileUrl = `${publicSiteUrl()}/practitioners/${profile.id}`;
    const { error: notifyError } = await admin.from("notifications").insert({
      user_id: userId,
      type: "profile_published",
      payload: { practitionerId: profile.id, actionUrl: `/practitioners/${profile.id}` },
    });
    if (notifyError) console.error("[publishPractitionerIfReady] notification failed:", notifyError);

    if (user.email) {
      const { subject, html } = practitionerProfilePublishedEmail({
        practitionerName: (user.full_name as string | null) ?? "",
        publicProfileUrl,
        locale: await localeForUser(userId),
      });
      await sendEmail({ to: user.email as string, subject, html });
    }
    return true;
  } catch (err) {
    console.error("[publishPractitionerIfReady] failed:", err);
    return false;
  }
}
