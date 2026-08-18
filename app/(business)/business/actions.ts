"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { sendEmail } from "@/lib/email/client";
import { adminNewOrgEmail, orgWelcomeEmail } from "@/lib/email/b2b-templates";
import { localeForEmail, localesForEmails } from "@/lib/email/locale";
import { inngest } from "@/lib/inngest/client";
import { getTranslations } from "next-intl/server";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface OrgRegistrationInput {
  legalName: string;
  companyId: string;
  tradeName: string;
  industry: string;
  employeeCount: number | null;
  contactEmail: string;
}

export interface OrgSummary {
  id: string;
  legalName: string;
  tradeName: string | null;
  employeeCount: number | null;
  contactEmail: string;
}

/**
 * The organisation the signed-in user belongs to — B2B notes #14–#16.
 *
 * Org access is granted through `org_members`, deliberately not through
 * `users.role`: the same person can be an HR manager here and a Heali patient
 * elsewhere without the two colliding.
 */
export async function fetchMyOrg(): Promise<OrgSummary | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const admin = createAdminClient();
  const { data: membership } = await admin
    .from("org_members")
    .select("org_id")
    .eq("user_id", user.id)
    .not("joined_at", "is", null)
    .limit(1)
    .maybeSingle();
  if (!membership) return null;

  const { data: org } = await admin
    .from("organizations")
    .select("id, legal_name, trade_name, employee_count, contact_email")
    .eq("id", membership.org_id)
    .single();
  if (!org) return null;

  return {
    id: org.id as string,
    legalName: org.legal_name as string,
    tradeName: (org.trade_name as string) ?? null,
    employeeCount: (org.employee_count as number) ?? null,
    contactEmail: org.contact_email as string,
  };
}

/**
 * Register an organisation — #15. Business details only, no payment: the card
 * is captured later, at the first send or when a retainer is activated (#67).
 *
 * The registering user becomes the owner (#49), the one member other people
 * can't remove.
 */
export async function registerOrganization(
  input: OrgRegistrationInput
): Promise<ActionResult & { orgId?: string }> {
  const t = await getTranslations("actionErrors");
  const rl = await checkRateLimit({ bucket: "org-signup", max: 3, windowSeconds: 300 });
  if (!rl.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("signInFirst") };

  const legalName = input.legalName.trim();
  const companyId = input.companyId.trim();
  if (legalName.length < 2) return { success: false, error: t("orgLegalNameRequired") };
  if (!/^\d{8,9}$/.test(companyId)) {
    return { success: false, error: t("orgCompanyIdInvalid") };
  }
  if (!input.contactEmail.includes("@")) {
    return { success: false, error: t("invalidEmailAddress") };
  }

  const admin = createAdminClient();

  // One org per user for now — the spec has no notion of belonging to two.
  const { data: existing } = await admin
    .from("org_members")
    .select("org_id")
    .eq("user_id", user.id)
    .limit(1);
  if (existing && existing.length > 0) {
    return { success: false, error: t("userAlreadyInOrg") };
  }

  const { data: org, error } = await admin
    .from("organizations")
    .insert({
      legal_name: legalName,
      company_id: companyId,
      trade_name: input.tradeName.trim() || null,
      industry: input.industry.trim() || null,
      employee_count: input.employeeCount,
      contact_email: input.contactEmail.trim(),
    })
    .select("id")
    .single();
  if (error || !org) {
    console.error("[registerOrganization] insert failed:", error);
    return { success: false, error: t("orgCreateFailed") };
  }

  const { error: memberError } = await admin.from("org_members").insert({
    org_id: org.id,
    user_id: user.id,
    email: user.email ?? input.contactEmail.trim(),
    is_owner: true,
    joined_at: new Date().toISOString(),
  });
  if (memberError) {
    console.error("[registerOrganization] owner insert failed:", memberError);
    // Don't strand an org nobody can reach.
    await admin.from("organizations").delete().eq("id", org.id);
    return { success: false, error: t("orgCreateFailed") };
  }

  // #91 — tell the Heali team a new org signed up so they can follow up.
  const { data: admins } = await admin.from("users").select("id, email").eq("role", "admin");
  if (admins && admins.length > 0) {
    await admin.from("notifications").insert(
      admins.map((a: { id: string }) => ({
        user_id: a.id,
        type: "new_organization",
        payload: {
          orgId: org.id,
          legalName,
          industry: input.industry.trim() || null,
          employeeCount: input.employeeCount,
        },
      }))
    );

    // The Heali team is a roster, not one address — resolve every admin's
    // language in a single lookup rather than one query per recipient.
    const adminEmails: string[] = admins
      .filter((a: { email: string | null }) => a.email)
      .map((a: { email: string }) => a.email);
    const adminLocales = await localesForEmails(adminEmails);
    const registeredAt = new Date();

    await Promise.all(
      adminEmails.map((adminEmail) => {
        const adminLocale = adminLocales.get(adminEmail.trim().toLowerCase()) ?? "he";
        const adminTemplate = adminNewOrgEmail({
          legalName,
          tradeName: input.tradeName.trim() || null,
          contactEmail: input.contactEmail.trim(),
          industry: input.industry.trim() || null,
          employeeCount: input.employeeCount,
          registeredAt: registeredAt.toLocaleString(adminLocale === "en" ? "en-GB" : "he-IL"),
          locale: adminLocale,
        });
        return sendEmail({
          to: adminEmail,
          subject: adminTemplate.subject,
          html: adminTemplate.html,
        });
      })
    );
  }

  // #77 — welcome mail, sent unconditionally to every new account. It goes to
  // the HR contact address, so their own stored preference decides the language.
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const contactEmail = input.contactEmail.trim();
  const welcome = orgWelcomeEmail({
    orgName: input.tradeName.trim() || legalName,
    dashboardLink: `${base}/business/dashboard`,
    locale: await localeForEmail(contactEmail),
  });
  await sendEmail({
    to: contactEmail,
    subject: welcome.subject,
    html: welcome.html,
  });

  // #78 — starts the 3-day clock for the "you haven't added anyone" nudge.
  await inngest.send({ name: "org/registered", data: { orgId: org.id } });

  return { success: true, orgId: org.id as string };
}

export interface OrgDashboardStats {
  employeeCount: number;
  giftsSent: number;
  employeesWhoBooked: number;
  /** #21 — personalises the empty state using the figure given at signup. */
  statedEmployeeCount: number | null;
}

/** Home panel figures — #19–#21. */
export async function fetchOrgDashboard(): Promise<OrgDashboardStats | null> {
  const org = await fetchMyOrg();
  if (!org) return null;

  const admin = createAdminClient();

  const [employeesRes, recipientsRes] = await Promise.all([
    admin.from("org_employees").select("id", { count: "exact", head: true }).eq("org_id", org.id),
    admin
      .from("org_gift_recipients")
      .select("claimed_by, org_gift_sends!inner(org_id)")
      .eq("org_gift_sends.org_id", org.id),
  ]);

  const recipients = recipientsRes.data ?? [];
  const claimedBy = recipients
    .map((r) => (r as { claimed_by: string | null }).claimed_by)
    .filter(Boolean) as string[];

  // #30 — "booked at least one treatment" is binary per employee, regardless
  // of how many sessions they used.
  let booked = 0;
  if (claimedBy.length > 0) {
    const { data: bookings } = await admin
      .from("bookings")
      .select("patient_id")
      .in("patient_id", [...new Set(claimedBy)]);
    booked = new Set((bookings ?? []).map((b: { patient_id: string }) => b.patient_id)).size;
  }

  return {
    employeeCount: employeesRes.count ?? 0,
    giftsSent: recipients.length,
    employeesWhoBooked: booked,
    statedEmployeeCount: org.employeeCount,
  };
}
