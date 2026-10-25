"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";

export interface ConversationListItem {
  id: string;
  otherUserId: string;
  otherUserName: string;
  otherUserAvatarUrl: string;
  lastMessage: string;
  lastMessageAt: string | null;
  unreadCount: number;
}

export interface MessageItem {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

interface ActionResult<T = unknown> {
  success: boolean;
  error?: string;
  data?: T;
  /**
   * Why a conversation couldn't be started, for the button to act on: a
   * signed-out visitor is sent to log in, any other account is told only
   * patients can message a therapist.
   */
  code?: "unauthenticated" | "not_patient" | "not_found";
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * List every conversation the current user participates in. Includes the
 * other party's display info, the most recent message preview, and the
 * count of unread incoming messages.
 */
export async function fetchConversations(): Promise<ConversationListItem[]> {
  const supabase = await createClient();
  const admin = createAdminClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const { data: convos } = await supabase
    .from("conversations")
    .select("id, patient_id, practitioner_user_id, last_message_at")
    .or(`patient_id.eq.${user.id},practitioner_user_id.eq.${user.id}`)
    .order("last_message_at", { ascending: false, nullsFirst: false });

  if (!convos || convos.length === 0) return [];

  const otherIds = Array.from(
    new Set(
      convos.map((c: { patient_id: string; practitioner_user_id: string }) =>
        c.patient_id === user.id ? c.practitioner_user_id : c.patient_id
      )
    )
  );

  const { data: otherUsers } = await admin
    .from("users")
    .select("id, full_name, profile_photo_url")
    .in("id", otherIds);

  const userMap: Record<string, { full_name: string; profile_photo_url: string | null }> = {};
  for (const u of otherUsers ?? []) {
    const row = u as { id: string; full_name: string; profile_photo_url: string | null };
    userMap[row.id] = { full_name: row.full_name, profile_photo_url: row.profile_photo_url };
  }

  // Fetch last message body + unread counts in two batched queries to avoid
  // an N+1 over conversations.
  const convoIds = convos.map((c: { id: string }) => c.id);
  const { data: lastMsgRows } = await supabase
    .from("messages")
    .select("conversation_id, body, created_at")
    .in("conversation_id", convoIds)
    .order("created_at", { ascending: false });
  const lastByConvo: Record<string, { body: string; createdAt: string }> = {};
  for (const m of lastMsgRows ?? []) {
    const row = m as { conversation_id: string; body: string; created_at: string };
    if (!lastByConvo[row.conversation_id]) {
      lastByConvo[row.conversation_id] = { body: row.body, createdAt: row.created_at };
    }
  }

  const { data: unreadRows } = await supabase
    .from("messages")
    .select("conversation_id")
    .in("conversation_id", convoIds)
    .neq("sender_id", user.id)
    .is("read_at", null);
  const unreadByConvo: Record<string, number> = {};
  for (const m of unreadRows ?? []) {
    const cid = (m as { conversation_id: string }).conversation_id;
    unreadByConvo[cid] = (unreadByConvo[cid] ?? 0) + 1;
  }

  return convos.map((c: { id: string; patient_id: string; practitioner_user_id: string; last_message_at: string | null }) => {
    const otherId = c.patient_id === user.id ? c.practitioner_user_id : c.patient_id;
    const other = userMap[otherId];
    const last = lastByConvo[c.id];
    return {
      id: c.id,
      otherUserId: otherId,
      otherUserName: other?.full_name ?? "",
      otherUserAvatarUrl: other?.profile_photo_url ?? "",
      lastMessage: last?.body ?? "",
      lastMessageAt: last?.createdAt ?? c.last_message_at,
      unreadCount: unreadByConvo[c.id] ?? 0,
    };
  });
}

export async function fetchMessages(conversationId: string): Promise<MessageItem[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("messages")
    .select("id, conversation_id, sender_id, body, read_at, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  return (data ?? []).map((m) => ({
    id: m.id,
    conversationId: m.conversation_id,
    senderId: m.sender_id,
    body: m.body,
    readAt: m.read_at,
    createdAt: m.created_at,
  }));
}

export async function sendMessage(
  conversationId: string,
  body: string
): Promise<ActionResult<MessageItem>> {
  const t = await getTranslations("actionErrors");
  const trimmed = body.trim();
  if (!trimmed) return { success: false, error: t("emptyMessage") };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const { data, error } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      sender_id: user.id,
      body: trimmed,
    })
    .select("id, conversation_id, sender_id, body, read_at, created_at")
    .single();
  if (error || !data) return { success: false, error: t("messageSendFailed") };

  // Bump conversation order. RLS allows the sender to update.
  await supabase
    .from("conversations")
    .update({ last_message_at: data.created_at })
    .eq("id", conversationId);

  return {
    success: true,
    data: {
      id: data.id,
      conversationId: data.conversation_id,
      senderId: data.sender_id,
      body: data.body,
      readAt: data.read_at,
      createdAt: data.created_at,
    },
  };
}

/**
 * Get-or-create a conversation between the current user and another party.
 * Caller passes the *other* user's id; current user becomes whichever side
 * matches their role (patient vs practitioner).
 */
export async function getOrCreateConversation(
  otherUserId: string
): Promise<ActionResult<{ id: string }>> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const admin = createAdminClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, code: "unauthenticated", error: t("notSignedIn") };
  if (otherUserId === user.id) return { success: false, error: t("cannotMessageSelf") };

  // Resolve roles: figure out which one is the patient vs the practitioner
  // so the (patient_id, practitioner_user_id) pair is consistent.
  const { data: rows } = await admin
    .from("users")
    .select("id, role")
    .in("id", [user.id, otherUserId]);
  const roleMap: Record<string, string> = {};
  for (const r of rows ?? []) {
    const row = r as { id: string; role: string };
    roleMap[row.id] = row.role;
  }

  // Client notes 2026-10-25 — a patient who also joined as a therapist keeps
  // role 'patient'; their practitioner profile makes them a therapist too
  // (lib/auth/practitioner-capability.ts). Writing to a therapist, such an
  // account is the patient side; writing to a plain patient, the therapist.
  const { data: profileRows } = await admin
    .from("practitioner_profiles")
    .select("user_id")
    .in("user_id", [user.id, otherUserId]);
  const hasPractitionerProfile = new Set(
    (profileRows ?? []).map((r) => (r as { user_id: string }).user_id)
  );
  const isTherapist = (id: string) =>
    roleMap[id] === "practitioner" || (roleMap[id] === "patient" && hasPractitionerProfile.has(id));

  let patientId: string;
  let practitionerUserId: string;
  if (roleMap[user.id] === "patient" && isTherapist(otherUserId)) {
    patientId = user.id;
    practitionerUserId = otherUserId;
  } else if (isTherapist(user.id) && roleMap[otherUserId] === "patient") {
    patientId = otherUserId;
    practitionerUserId = user.id;
  } else if (isTherapist(otherUserId)) {
    // An admin, or a therapist writing to another therapist (client notes
    // 2026-10-04 §4: this used to read as the button simply not working).
    const tFix = await getTranslations("discoveryFix");
    return { success: false, code: "not_patient", error: tFix("messagePatientsOnly") };
  } else {
    return { success: false, error: t("conversationRolesInvalid") };
  }

  // Try existing first
  const { data: existing } = await supabase
    .from("conversations")
    .select("id")
    .eq("patient_id", patientId)
    .eq("practitioner_user_id", practitionerUserId)
    .maybeSingle();
  if (existing) return { success: true, data: { id: existing.id } };

  // Service role: there is no INSERT policy on conversations, so the caller's
  // own client could never create one. The pairing was decided above — the
  // caller is one side, and it is always a patient with a therapist.
  const { data, error } = await admin
    .from("conversations")
    .insert({ patient_id: patientId, practitioner_user_id: practitionerUserId })
    .select("id")
    .single();
  if (error || !data) {
    // 23505 — the pair was created a moment ago (a double click, another tab).
    if (error?.code === "23505") {
      const { data: raced } = await supabase
        .from("conversations")
        .select("id")
        .eq("patient_id", patientId)
        .eq("practitioner_user_id", practitionerUserId)
        .maybeSingle();
      if (raced) return { success: true, data: { id: raced.id } };
    }
    return { success: false, error: t("conversationCreateFailed") };
  }
  return { success: true, data: { id: data.id } };
}

/**
 * "Send a message" from a therapist's card or profile — client notes
 * 2026-10-04 §4. Takes the public profile id the card and the page already
 * have, and opens (or creates) the conversation with that therapist's account.
 * Only a profile the visitor can open is reachable, as with favorites.
 */
export async function startConversationWithPractitioner(
  practitionerId: string
): Promise<ActionResult<{ id: string }>> {
  const t = await getTranslations("actionErrors");
  if (!UUID_PATTERN.test(practitionerId)) {
    return { success: false, code: "not_found", error: t("practitionerNotFound") };
  }
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, code: "unauthenticated", error: t("notSignedIn") };

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("user_id")
    .eq("id", practitionerId)
    .eq("verification_status", "approved")
    .eq("is_publicly_visible", true)
    .maybeSingle();
  if (!profile?.user_id) return { success: false, code: "not_found", error: t("practitionerNotFound") };

  return getOrCreateConversation(profile.user_id as string);
}

/**
 * Flip read_at on every unread incoming message in this conversation.
 * RLS only lets the recipient (i.e. sender_id <> auth.uid) do this.
 */
export async function markConversationRead(conversationId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const { error } = await supabase
    .from("messages")
    .update({ read_at: new Date().toISOString() })
    .eq("conversation_id", conversationId)
    .neq("sender_id", user.id)
    .is("read_at", null);
  if (error) return { success: false, error: t("markReadFailed") };
  return { success: true };
}
