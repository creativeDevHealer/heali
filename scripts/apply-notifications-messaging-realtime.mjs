// Applies the two migrations that were only ever documented as "run this in
// the Supabase SQL editor" and therefore never got applied:
//
//   db/migrations/2026-05-notifications-rls-realtime.sql
//   db/migrations/2026-05-messaging.sql   (RLS + realtime portion)
//
// Two things were broken as a result:
//   - notifications had RLS OFF and no policies, so any authenticated user
//     could read every other user's notifications
//   - the supabase_realtime publication was empty, so the notification bell
//     (#66) and the chat thread never received live events
//
// Idempotent — safe to re-run.
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

const statements = [
  // ── notifications ────────────────────────────────────────────────
  `ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY`,
  `DROP POLICY IF EXISTS "notifications_select_own" ON public.notifications`,
  `CREATE POLICY "notifications_select_own" ON public.notifications
     FOR SELECT TO authenticated USING (user_id = auth.uid())`,
  `DROP POLICY IF EXISTS "notifications_update_own" ON public.notifications`,
  `CREATE POLICY "notifications_update_own" ON public.notifications
     FOR UPDATE TO authenticated
     USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid())`,

  // ── conversations / messages ─────────────────────────────────────
  // Both participants are users.id, so one predicate covers patient and
  // practitioner alike.
  `ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY`,
  `DROP POLICY IF EXISTS "conversations_select_participant" ON public.conversations`,
  `CREATE POLICY "conversations_select_participant" ON public.conversations
     FOR SELECT TO authenticated
     USING (patient_id = auth.uid() OR practitioner_user_id = auth.uid())`,

  // sendMessage() inserts with the *caller's* client, not the service role,
  // so an INSERT policy is required or sending breaks the moment RLS is on.
  `DROP POLICY IF EXISTS "conversations_update_participant" ON public.conversations`,
  `CREATE POLICY "conversations_update_participant" ON public.conversations
     FOR UPDATE TO authenticated
     USING (patient_id = auth.uid() OR practitioner_user_id = auth.uid())
     WITH CHECK (patient_id = auth.uid() OR practitioner_user_id = auth.uid())`,

  `ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY`,
  `DROP POLICY IF EXISTS "messages_select_participant" ON public.messages`,
  `CREATE POLICY "messages_select_participant" ON public.messages
     FOR SELECT TO authenticated
     USING (EXISTS (
       SELECT 1 FROM public.conversations c
       WHERE c.id = messages.conversation_id
         AND (c.patient_id = auth.uid() OR c.practitioner_user_id = auth.uid())
     ))`,
  `DROP POLICY IF EXISTS "messages_insert_participant" ON public.messages`,
  // Sender must be the caller AND a participant — so nobody can post into a
  // thread they're not in, or forge another user's authorship.
  `CREATE POLICY "messages_insert_participant" ON public.messages
     FOR INSERT TO authenticated
     WITH CHECK (
       sender_id = auth.uid()
       AND EXISTS (
         SELECT 1 FROM public.conversations c
         WHERE c.id = messages.conversation_id
           AND (c.patient_id = auth.uid() OR c.practitioner_user_id = auth.uid())
       )
     )`,
  `DROP POLICY IF EXISTS "messages_update_participant" ON public.messages`,
  // markConversationRead() stamps read_at on the recipient's rows.
  `CREATE POLICY "messages_update_participant" ON public.messages
     FOR UPDATE TO authenticated
     USING (EXISTS (
       SELECT 1 FROM public.conversations c
       WHERE c.id = messages.conversation_id
         AND (c.patient_id = auth.uid() OR c.practitioner_user_id = auth.uid())
     ))`,
];

// Realtime publication membership — guarded so re-runs are no-ops.
const realtimeTables = ["notifications", "messages", "conversations"];

await sql.begin(async (tx) => {
  for (const stmt of statements) await tx.unsafe(stmt);

  for (const table of realtimeTables) {
    await tx.unsafe(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_publication_tables
          WHERE pubname = 'supabase_realtime'
            AND schemaname = 'public'
            AND tablename = '${table}'
        ) THEN
          ALTER PUBLICATION supabase_realtime ADD TABLE public.${table};
        END IF;
      END $$;
    `);
  }
});

const policies = await sql`
  SELECT tablename, count(*)::int AS n FROM pg_policies
  WHERE tablename IN ('notifications', 'conversations', 'messages')
  GROUP BY tablename ORDER BY tablename
`;
const published = await sql`
  SELECT tablename FROM pg_publication_tables
  WHERE pubname = 'supabase_realtime' ORDER BY tablename
`;

console.log("policies:", policies.map((r) => `${r.tablename}=${r.n}`).join(" "));
console.log("realtime publication:", published.map((r) => r.tablename).join(", "));

await sql.end();
