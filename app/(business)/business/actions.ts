"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { sendEmail } from "@/lib/email/client";
import { adminNewOrgEmail, orgWelcomeEmail } from "@/lib/email/b2b-templates";
import { localeForEmail, localesForEmails } from "@/lib/email/locale";
import { inngest } from "@/lib/inngest/client";
import { sendVerificationCode } from "@/lib/auth/auth-email";
import { insertUserRow } from "@/lib/auth/orphaned-email";
import type { Locale } from "@/i18n/request";
import { getLocale, getTranslations } from "next-intl/server";
import { syncLeadToCrm } from "@/lib/crm/gohighlevel";
import { publicSiteUrl } from "@/lib/site-url";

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

export interface BusinessRegistrationState {
  signedIn: boolean;
  email: string | null;
  /** The organisation this user already belongs to, if any. */
  orgName: string | null;
}

/** What the registration page needs to know before showing the form. */
export async function fetchBusinessRegistrationState(): Promise<BusinessRegistrationState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { signedIn: false, email: null, orgName: null };

  const org = await fetchMyOrg();
  return {
    signedIn: true,
    email: user.email ?? null,
    orgName: org ? org.tradeName || org.legalName : null,
  };
}

/** A new organisation owner's own login — only when nobody is signed in. */
export interface OrgOwnerAccountInput {
  fullName: string;
  password: string;
  acceptedTerms: boolean;
}

/**
 * Register an organisation — #15. Business details only, no payment: the card
 * is captured later, at the first send or when a retainer is activated (#67).
 *
 * The registering user becomes the owner (#49), the one member other people
 * can't remove.
 *
 * Completing the form IS the registration (client request, 2026-09). A visitor
 * who isn't signed in gives a name and password with the company details, and
 * this creates their account together with the organisation. It used to reject
 * them only after the whole form was filled, with "sign in first". The contact
 * email doubles as the login, and is verified with a code like any sign-up.
 */
export async function registerOrganization(
  input: OrgRegistrationInput,
  account?: OrgOwnerAccountInput
): Promise<
  ActionResult & {
    orgId?: string;
    needsVerification?: boolean;
    canLogIn?: boolean;
    /** False when the new owner's verification code couldn't be sent. */
    codeSent?: boolean;
  }
> {
  const t = await getTranslations("actionErrors");
  const rl = await checkRateLimit({ bucket: "org-signup", max: 3, windowSeconds: 300 });
  if (!rl.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const legalName = input.legalName.trim();
  const companyId = input.companyId.trim();
  const contactEmail = input.contactEmail.trim();
  if (legalName.length < 2) return { success: false, error: t("orgLegalNameRequired") };
  if (!/^\d{8,9}$/.test(companyId)) {
    return { success: false, error: t("orgCompanyIdInvalid") };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contactEmail)) {
    return { success: false, error: t("invalidEmailAddress") };
  }

  const fullName = account?.fullName.trim() ?? "";
  if (!user) {
    if (fullName.length < 2 || (account?.password.length ?? 0) < 8) {
      return { success: false, error: t("orgAccountDetailsRequired") };
    }
    if (!account?.acceptedTerms) {
      return { success: false, error: (await getTranslations("validation"))("acceptTermsRequired") };
    }
  }

  const admin = createAdminClient();

  // One org per user for now — the spec has no notion of belonging to two.
  // Only a membership they actually joined counts: a pending invite to someone
  // else's team used to block registering here, while the dashboard (which
  // counts joined memberships only) sent them back to this page — a loop.
  if (user) {
    const { data: existing } = await admin
      .from("org_members")
      .select("org_id")
      .eq("user_id", user.id)
      .not("joined_at", "is", null)
      .limit(1);
    if (existing && existing.length > 0) {
      return { success: false, error: t("userAlreadyInOrg") };
    }
  }

  // No session: create the owner's account first, so the organisation always
  // has someone who can log into it.
  let ownerId = user?.id ?? null;
  const ownerEmail = user?.email ?? contactEmail;
  if (!user && account) {
    const { data: created, error: authError } = await admin.auth.admin.createUser({
      email: contactEmail,
      password: account.password,
      email_confirm: false,
      user_metadata: { full_name: fullName, role: "patient" },
    });
    if (authError || !created.user) {
      const msg = (authError?.message ?? "").toLowerCase();
      if (msg.includes("already")) {
        return { success: false, error: t("emailAlreadyRegisteredVerified"), canLogIn: true };
      }
      if (msg.includes("rate limit") || msg.includes("too many")) {
        return { success: false, error: t("signupLimitReached") };
      }
      console.error("[registerOrganization] account create failed:", authError);
      return { success: false, error: t("orgCreateFailed") };
    }

    // Org access comes from org_members, not users.role, so the owner is a
    // plain account. Onboarded from the start: there is no patient
    // registration for them to finish.
    const { error: userInsertError } = await insertUserRow({
      id: created.user.id,
      email: contactEmail,
      full_name: fullName,
      role: "patient",
      onboarding_completed: true,
      terms_accepted_at: new Date().toISOString(),
    });
    if (userInsertError) {
      console.error("[registerOrganization] users insert failed:", userInsertError);
      await admin.auth.admin.deleteUser(created.user.id);
      return { success: false, error: t("orgCreateFailed") };
    }
    ownerId = created.user.id;
  }
  if (!ownerId) return { success: false, error: t("signInFirst") };

  // Undo a just-created owner account if the organisation can't be created, so
  // the address isn't left registered to an empty account.
  const discardNewAccount = async () => {
    if (user || !ownerId) return;
    await admin.from("users").delete().eq("id", ownerId);
    await admin.auth.admin.deleteUser(ownerId);
  };

  const { data: org, error } = await admin
    .from("organizations")
    .insert({
      legal_name: legalName,
      company_id: companyId,
      trade_name: input.tradeName.trim() || null,
      industry: input.industry.trim() || null,
      employee_count: input.employeeCount,
      contact_email: contactEmail,
    })
    .select("id")
    .single();
  if (error || !org) {
    console.error("[registerOrganization] insert failed:", error);
    await discardNewAccount();
    return { success: false, error: t("orgCreateFailed") };
  }

  const { error: memberError } = await admin.from("org_members").insert({
    org_id: org.id,
    user_id: ownerId,
    email: ownerEmail,
    is_owner: true,
    joined_at: new Date().toISOString(),
  });
  if (memberError) {
    console.error("[registerOrganization] owner insert failed:", memberError);
    // Don't strand an org nobody can reach.
    await admin.from("organizations").delete().eq("id", org.id);
    await discardNewAccount();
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
  // The site's address. NEXT_PUBLIC_APP_URL, read here before, isn't part of
  // the env (NEXT_PUBLIC_SITE_URL is), so this link fell back to localhost.
  const base = publicSiteUrl();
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

  // Privacy Policy §12.2 — the new organisation goes to the CRM as a lead.
  // Queued after the response; never affects the registration.
  syncLeadToCrm(
    "organization_registered",
    {
      email: contactEmail,
      fullName: fullName || (user?.user_metadata?.full_name as string | undefined) || null,
      companyName: input.tradeName.trim() || legalName,
    },
    {
      legal_name: legalName,
      industry: input.industry.trim() || null,
      employee_count: input.employeeCount,
    },
    { eventId: `organization_registered:${org.id as string}`, orgId: org.id as string }
  );

  // A brand-new owner verifies their address with a code, exactly like any
  // other sign-up. The organisation already exists, so they land on its
  // dashboard as soon as the code is accepted.
  if (!user) {
    const sent = await sendVerificationCode(contactEmail, (await getLocale()) as Locale);
    if (!sent.success) console.error("[registerOrganization] verification email failed");
    return { success: true, orgId: org.id as string, needsVerification: true, codeSent: sent.success };
  }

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
