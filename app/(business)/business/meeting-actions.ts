"use server";

import { getLocale, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { sendEmail } from "@/lib/email/client";
import { adminMeetingRequestEmail } from "@/lib/email/b2b-templates";
import { localesForEmails } from "@/lib/email/locale";
import { randomUUID } from "node:crypto";
import { isCrmEnabled, syncLeadToCrm } from "@/lib/crm/gohighlevel";
import { isMissingTableError } from "@/lib/supabase/schema-errors";
import { publicSiteUrl } from "@/lib/site-url";
import {
  MEETING_LIMITS,
  MEETING_TEAM_SIZES,
  type MeetingRequestInput,
  type MeetingRequestResult,
} from "@/lib/business/meeting";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * "Book an intro meeting" — client notes 2026-10-19, the second button in the
 * business landing hero.
 *
 * The request is stored, sent to the CRM (where the sales team works from) and
 * announced to every admin by bell and email. Storing is best-effort until
 * db/migrations/2026-10-business-meetings.sql has run: without the table the
 * CRM and the admin email carry it, and only when neither can is the request
 * refused rather than silently dropped.
 */
export async function requestBusinessMeeting(
  input: MeetingRequestInput
): Promise<MeetingRequestResult> {
  const t = await getTranslations("business.landing.meeting.errors");
  const tActions = await getTranslations("actionErrors");

  const fullName = String(input.fullName ?? "").trim().slice(0, MEETING_LIMITS.fullName);
  const companyName = String(input.companyName ?? "").trim().slice(0, MEETING_LIMITS.companyName);
  const email = String(input.email ?? "").trim().toLowerCase();
  const phone = String(input.phone ?? "").trim();
  const message = String(input.message ?? "").trim().slice(0, MEETING_LIMITS.message) || null;
  const teamSize = MEETING_TEAM_SIZES.find((size) => size === input.teamSize);

  const fieldErrors: NonNullable<Extract<MeetingRequestResult, { success: false }>["fieldErrors"]> = {};
  if (!fullName) fieldErrors.fullName = "required";
  if (!companyName) fieldErrors.companyName = "required";
  if (!email) fieldErrors.email = "required";
  else if (email.length > MEETING_LIMITS.email || !EMAIL_RE.test(email)) fieldErrors.email = "invalidEmail";
  const digits = phone.replace(/\D/g, "");
  if (!phone) fieldErrors.phone = "required";
  else if (phone.length > MEETING_LIMITS.phone || digits.length < 9 || digits.length > 15) {
    fieldErrors.phone = "invalidPhone";
  }
  if (!teamSize) fieldErrors.teamSize = "required";
  if (Object.keys(fieldErrors).length > 0 || !teamSize) return { success: false, fieldErrors };

  // Per visitor: the form is public, so a script can't flood the table, the
  // CRM or the admins' inboxes through it.
  const rl = await checkRateLimit({ bucket: "business-meeting", max: 3, windowSeconds: 600 });
  if (!rl.success) {
    return { success: false, error: tActions("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const locale = await getLocale();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const admin = createAdminClient();
  const { data: row, error } = await admin
    .from("business_meeting_requests")
    .insert({
      full_name: fullName,
      company_name: companyName,
      email,
      phone,
      team_size: teamSize,
      message,
      locale,
      user_id: user?.id ?? null,
    })
    .select("id")
    .single();

  let stored = Boolean(row);
  if (error) {
    stored = false;
    if (!isMissingTableError(error)) console.error("[requestBusinessMeeting] insert failed:", error);
  }

  syncLeadToCrm(
    "business_meeting_requested",
    { email, phone, fullName, companyName },
    { team_size: teamSize, message, locale, lead_source: "business_landing" },
    { eventId: `business_meeting_requested:${(row?.id as string | undefined) ?? randomUUID()}` }
  );

  const notified = await notifyAdminsOfMeetingRequest({
    fullName,
    companyName,
    email,
    phone,
    teamSize,
    message,
  });

  if (!stored && !isCrmEnabled("sales") && !notified) {
    return { success: false, error: t("failed") };
  }
  return { success: true };
}

/** Bell + email to every admin. Returns whether at least one email went out. */
async function notifyAdminsOfMeetingRequest(params: {
  fullName: string;
  companyName: string;
  email: string;
  phone: string;
  teamSize: string;
  message: string | null;
}): Promise<boolean> {
  try {
    const admin = createAdminClient();
    const { data: admins } = await admin.from("users").select("id, email").eq("role", "admin");
    if (!admins || admins.length === 0) return false;

    const { error } = await admin.from("notifications").insert(
      admins.map((a: { id: string }) => ({
        user_id: a.id,
        type: "business_meeting_requested",
        payload: {
          fullName: params.fullName,
          companyName: params.companyName,
          teamSize: params.teamSize,
        },
      }))
    );
    if (error) console.error("[requestBusinessMeeting] notification failed:", error);

    const emails = admins
      .map((a: { email: string | null }) => a.email)
      .filter((e): e is string => Boolean(e));
    const locales = await localesForEmails(emails);
    const link = `${publicSiteUrl()}/admin/b2b-analytics`;
    const requestedAt = new Date();
    const results = await Promise.all(
      emails.map(async (address) => {
        const adminLocale = locales.get(address.trim().toLowerCase()) ?? "he";
        const template = adminMeetingRequestEmail({
          ...params,
          requestedAt: requestedAt.toLocaleString(adminLocale === "en" ? "en-GB" : "he-IL", {
            timeZone: "Asia/Jerusalem",
          }),
          link,
          locale: adminLocale,
        });
        // Replying goes straight to the person who asked.
        const sent = await sendEmail({
          to: address,
          subject: template.subject,
          html: template.html,
          replyTo: params.email,
        });
        return sent.success;
      })
    );
    return results.some(Boolean);
  } catch (err) {
    console.error("[requestBusinessMeeting] notify failed:", err);
    return false;
  }
}
