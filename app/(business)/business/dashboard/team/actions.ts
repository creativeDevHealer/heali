"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { orgTeamInviteEmail } from "@/lib/email/templates";
import { localeForEmail } from "@/lib/email/locale";
import { fetchMyOrg } from "../../actions";
import { getTranslations } from "next-intl/server";
import { publicSiteUrl } from "@/lib/site-url";

interface ActionResult {
  success: boolean;
  error?: string;
}

export type TeamMemberStatus = "owner" | "active" | "pending";

export interface TeamMemberRow {
  id: string;
  fullName: string | null;
  email: string;
  joinedAt: string | null;
  status: TeamMemberStatus;
  isSelf: boolean;
}

/**
 * Everyone with access to the org account — B2B note #50.
 *
 * Active members and pending invites live in the same table and are listed
 * together; the difference is only whether `joined_at` is set. There are no
 * permission levels (#49) — the owner flag exists solely so the last person
 * standing can't be removed by someone they invited.
 */
export async function fetchTeamMembers(): Promise<TeamMemberRow[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const org = await fetchMyOrg();
  if (!org) return [];

  const admin = createAdminClient();
  const { data } = await admin
    .from("org_members")
    .select("id, email, is_owner, joined_at, user_id, users ( full_name )")
    .eq("org_id", org.id)
    .order("is_owner", { ascending: false })
    .order("invited_at", { ascending: true });

  return (data ?? []).map((m: Record<string, unknown>) => {
    const linked = m.users as unknown as { full_name: string | null } | null;
    return {
      id: m.id as string,
      fullName: linked?.full_name ?? null,
      email: m.email as string,
      joinedAt: (m.joined_at as string) ?? null,
      status: m.is_owner ? "owner" : m.joined_at ? "active" : "pending",
      isSelf: Boolean(user && m.user_id === user.id),
    };
  });
}

/**
 * Invite someone to the dashboard — #53.
 *
 * Any existing member can invite, not just the owner. If the address is
 * already on the list we return the existing row rather than creating a
 * duplicate, matching the email-is-identity rule used for the roster.
 */
export async function inviteTeamMember(email: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };

  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized)) {
    return { success: false, error: t("invalidEmailAddress") };
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("org_members")
    .select("id, joined_at")
    .eq("org_id", org.id)
    .eq("email", normalized)
    .maybeSingle();

  if (existing) {
    return {
      success: false,
      error: existing.joined_at ? t("alreadyTeamMember") : t("inviteAlreadySent"),
    };
  }

  // If the invitee already has a Heali account, link it now so accepting is a
  // single click rather than a forced re-registration.
  const { data: existingUser } = await admin
    .from("users")
    .select("id")
    .eq("email", normalized)
    .maybeSingle();

  const { data: member, error } = await admin
    .from("org_members")
    .insert({
      org_id: org.id,
      email: normalized,
      user_id: existingUser?.id ?? null,
      is_owner: false,
    })
    .select("invite_token")
    .single();

  if (error || !member) {
    console.error("[inviteTeamMember] insert failed:", error);
    return { success: false, error: t("inviteSendFailed") };
  }

  const base = publicSiteUrl();
  // An invitee with no Heali account yet has no stored preference, and falls
  // back to Hebrew.
  const template = orgTeamInviteEmail({
    orgName: org.tradeName || org.legalName,
    joinLink: `${base}/business/join/${member.invite_token}`,
    locale: await localeForEmail(normalized),
  });
  await sendEmail({ to: normalized, subject: template.subject, html: template.html });

  return { success: true };
}

/**
 * Revoke access (#51) or withdraw an unaccepted invite (#52).
 *
 * Both are the same delete — the row is the access grant. Org data (roster,
 * gift history) is untouched; only this person's association with the org
 * goes away. The owner row can never be removed.
 */
export async function removeTeamMember(memberId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };

  const admin = createAdminClient();
  const { data: member } = await admin
    .from("org_members")
    .select("id, is_owner")
    .eq("id", memberId)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!member) return { success: false, error: t("teamMemberNotFound") };
  if (member.is_owner) return { success: false, error: t("cannotRemoveOwner") };

  const { error } = await admin.from("org_members").delete().eq("id", memberId);
  if (error) return { success: false, error: t("removeAccessFailed") };
  return { success: true };
}

export interface JoinPreview {
  orgName: string;
  email: string;
  alreadyJoined: boolean;
}

/** Readable signed-out so the join page can name the org before asking to log in. */
export async function fetchJoinPreview(token: string): Promise<JoinPreview | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("org_members")
    .select("email, joined_at, organizations!inner ( legal_name, trade_name )")
    .eq("invite_token", token)
    .maybeSingle();

  if (!data) return null;
  const org = data.organizations as unknown as {
    legal_name: string;
    trade_name: string | null;
  };
  return {
    orgName: org.trade_name || org.legal_name,
    email: data.email as string,
    alreadyJoined: Boolean(data.joined_at),
  };
}

/**
 * Accept an invite — the other half of #53.
 *
 * Stamping `joined_at` is what flips the row from "ממתין לאישור" to "פעיל" and
 * is also what `fetchMyOrg` requires, so access begins exactly here.
 */
export async function acceptTeamInvite(token: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("signInToJoin") };

  const admin = createAdminClient();
  const { data: member } = await admin
    .from("org_members")
    .select("id, joined_at, user_id")
    .eq("invite_token", token)
    .maybeSingle();

  // A cancelled invite (#52) deletes the row, so an invalidated link lands here.
  if (!member) return { success: false, error: t("inviteInvalidOrCancelled") };
  if (member.joined_at && member.user_id !== user.id) {
    return { success: false, error: t("inviteAlreadyUsed") };
  }

  const { error } = await admin
    .from("org_members")
    .update({ user_id: user.id, joined_at: member.joined_at ?? new Date().toISOString() })
    .eq("id", member.id);

  if (error) {
    console.error("[acceptTeamInvite] update failed:", error);
    return { success: false, error: t("joinOrgFailed") };
  }
  return { success: true };
}
