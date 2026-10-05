import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MessagingShell } from "@/components/messaging/messaging-shell";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PatientMessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ conversation?: string | string[] }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=%2Fpatient-messages");

  // "Send a message" on a therapist's card or profile opens that thread here
  // (client notes 2026-10-04 §4).
  const requested = (await searchParams).conversation;
  const conversationId = typeof requested === "string" && UUID_PATTERN.test(requested) ? requested : null;

  return (
    <MessagingShell currentUserId={user.id} role="patient" initialConversationId={conversationId} />
  );
}
