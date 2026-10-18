"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Search, Send, ChevronRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { EmptyState } from "@/components/shared/empty-state";
import { PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";
import { createClient } from "@/lib/supabase/client";
import {
  fetchConversations,
  fetchMessages,
  sendMessage,
  markConversationRead,
  type ConversationListItem,
  type MessageItem,
} from "@/lib/messaging/actions";

interface MessagingShellProps {
  /** Authenticated user id — used to attribute messages and filter realtime. */
  currentUserId: string;
  /**
   * Whose inbox this is. Only the empty-state wording differs between them, and
   * it's a role rather than a string so the caller can't pass copy that
   * silently overrides the translated version.
   */
  role: "patient" | "practitioner";
  /**
   * The conversation to open on arrival — "send a message" on a therapist's
   * card or profile lands here with it (client notes 2026-10-04 §4).
   */
  initialConversationId?: string | null;
}

function formatClock(iso: string | null, locale: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date();
  const tag = locale === "en" ? "en-GB" : "he-IL";
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString(tag, { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString(tag, { day: "2-digit", month: "2-digit" });
}

/**
 * A message as the thread holds it. One still on its way to the server has a
 * temporary id and `pendingId` set; it is swapped for the saved row as soon as
 * either the send returns or Realtime delivers it, whichever comes first.
 */
type ThreadMessage = MessageItem & { pendingId?: string };

const byCreatedAt = (a: ThreadMessage, b: ThreadMessage) => a.createdAt.localeCompare(b.createdAt);

/**
 * A freshly loaded thread plus whatever arrived locally meanwhile: saved rows
 * merged by id (so nothing shows twice), unsent ones kept at the end.
 */
function mergeThread(saved: ThreadMessage[], local: ThreadMessage[]): ThreadMessage[] {
  const ids = new Set(saved.map((m) => m.id));
  const extra = local.filter((m) => !m.pendingId && !ids.has(m.id));
  const pending = local.filter((m) => m.pendingId);
  return [...[...saved, ...extra].sort(byCreatedAt), ...pending];
}

/**
 * Put a saved message into the thread exactly once. If it's already there
 * (the send returned before Realtime, or the other way round), nothing
 * changes; if it's the sender's own message echoing back, it takes the place
 * of its optimistic copy instead of appearing a second time.
 */
function upsertSaved(
  list: ThreadMessage[],
  saved: MessageItem,
  opts: { pendingId?: string; isMine: boolean }
): ThreadMessage[] {
  if (list.some((m) => m.id === saved.id)) {
    return opts.pendingId ? list.filter((m) => m.id !== opts.pendingId) : list;
  }
  const slot = opts.pendingId
    ? list.findIndex((m) => m.id === opts.pendingId)
    : opts.isMine
      ? list.findIndex((m) => m.pendingId && m.body === saved.body)
      : -1;
  if (slot === -1) return [...list, saved];
  const next = [...list];
  next[slot] = saved;
  return next;
}

export function MessagingShell({ currentUserId, role, initialConversationId = null }: MessagingShellProps) {
  const t = useTranslations("messaging");
  const tPlus = useTranslations("practitionerPlus.messaging");
  const locale = useLocale();
  const resolvedTitle = t("title");
  const resolvedEmptyTitle = t("emptyTitle");
  const resolvedEmptyDescription =
    role === "patient" ? t("emptyDescriptionPatient") : t("emptyDescriptionPractitioner");
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  // Dropped again below if the list doesn't contain it (not this user's).
  const [selectedId, setSelectedId] = useState<string | null>(initialConversationId);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [isLoadingConvos, setIsLoadingConvos] = useState(true);
  const [isLoadingMsgs, setIsLoadingMsgs] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  // The open thread, readable from the Realtime callback without re-subscribing
  // on every selection. The callback used to read it through a setSelectedId
  // updater and append inside it — a side effect in an updater, which React
  // may run twice, and one that never checked for a message already shown.
  const selectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  // Initial conversation load
  useEffect(() => {
    void fetchConversations().then((list) => {
      setConversations(list);
      setIsLoadingConvos(false);
      // A conversation id from the URL that isn't one of theirs opens nothing.
      if (initialConversationId && !list.some((c) => c.id === initialConversationId)) {
        setSelectedId((current) => (current === initialConversationId ? null : current));
      }
    });
  }, [initialConversationId]);

  // Realtime: any message INSERT might affect us. Refresh convo list and,
  // if the new message belongs to the open thread, append it locally.
  useEffect(() => {
    if (!currentUserId) return;
    const supabase = createClient();

    const channel = supabase
      .channel(`messaging:${currentUserId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        async (payload) => {
          const msg = payload.new as {
            id: string;
            conversation_id: string;
            sender_id: string;
            body: string;
            read_at: string | null;
            created_at: string;
          };
          // RLS already filters to messages we can see. Add it if it's the
          // open thread — once, by id, and in place of the sender's own
          // optimistic copy (the send's reply may arrive before or after).
          const isOpenThread = selectedIdRef.current === msg.conversation_id;
          const isMine = msg.sender_id === currentUserId;
          if (isOpenThread) {
            setMessages((prev) =>
              upsertSaved(
                prev,
                {
                  id: msg.id,
                  conversationId: msg.conversation_id,
                  senderId: msg.sender_id,
                  body: msg.body,
                  readAt: msg.read_at,
                  createdAt: msg.created_at,
                },
                { isMine }
              )
            );
            // Read on arrival while the thread is open, so it doesn't come
            // back as unread in the list refreshed below.
            if (!isMine) await markConversationRead(msg.conversation_id).catch(() => undefined);
          }
          // Refresh the conversation list so previews + ordering update.
          const fresh = await fetchConversations();
          setConversations(fresh);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [currentUserId]);

  // Load messages + mark read whenever the selection changes
  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      return;
    }
    setIsLoadingMsgs(true);
    // A quick switch between threads must not let the slower, older load land
    // on top of the newer one.
    let cancelled = false;
    void fetchMessages(selectedId).then((list) => {
      if (cancelled) return;
      // Keep anything Realtime delivered (or the user sent) while loading.
      setMessages((prev) =>
        mergeThread(list, prev.filter((m) => m.conversationId === selectedId))
      );
      setIsLoadingMsgs(false);
    });
    void markConversationRead(selectedId).then(() => {
      // Locally clear the unread badge for this convo
      setConversations((prev) =>
        prev.map((c) => (c.id === selectedId ? { ...c, unreadCount: 0 } : c))
      );
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const filtered = conversations.filter(
    (c) => !search || c.otherUserName.toLowerCase().includes(search.toLowerCase())
  );

  /**
   * Optimistic send: the message shows at once, marked as sending, and is
   * swapped for the saved row when it comes back — by the send's reply or by
   * Realtime, whichever is first, and never both (see upsertSaved). A failure
   * takes it out again and gives the text back to the composer.
   */
  const handleSend = async () => {
    const body = draft.trim();
    const conversationId = selectedId;
    if (!conversationId || !body || isSending) return;
    const pendingId = `pending-${crypto.randomUUID()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: pendingId,
        pendingId,
        conversationId,
        senderId: currentUserId,
        body,
        readAt: null,
        createdAt: new Date().toISOString(),
      },
    ]);
    setDraft("");
    setIsSending(true);

    const fail = (error?: string) => {
      setMessages((prev) => prev.filter((m) => m.id !== pendingId));
      // Give the text back unless something new has been typed meanwhile.
      setDraft((current) => current || body);
      toast.error(error ?? t("sendFailed"));
    };
    try {
      const result = await sendMessage(conversationId, body);
      if (result.success && result.data) {
        const saved = result.data;
        setMessages((prev) => upsertSaved(prev, saved, { pendingId, isMine: true }));
        setConversations((prev) =>
          prev.map((c) =>
            c.id === conversationId
              ? { ...c, lastMessage: saved.body, lastMessageAt: saved.createdAt }
              : c
          )
        );
      } else {
        fail(result.error);
      }
    } catch (err) {
      console.error("[MessagingShell] send failed:", err);
      fail();
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
        <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-6">{resolvedTitle}</h1>

        <div className="flex h-[calc(100dvh-170px)] min-h-[420px] overflow-hidden rounded-[12px] border border-border bg-white md:h-[600px]">
          {/* Conversations list — right side in RTL. On mobile it takes the
              full panel and hides once a conversation is opened. */}
          <div
            className={`w-full shrink-0 flex-col border-l border-border md:w-[350px] ${
              selectedId ? "hidden md:flex" : "flex"
            }`}
          >
            <div className="p-3 border-b border-border">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("searchPlaceholder")}
                  className="ps-9 h-[40px] text-[14px]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto">
              {isLoadingConvos ? (
                <div className="flex items-center justify-center h-32"><Spinner /></div>
              ) : filtered.length === 0 ? (
                <div className="flex items-center justify-center h-full">
                  <p className="text-[14px] text-muted-foreground">
                    {conversations.length === 0 ? resolvedEmptyTitle : t("noResults")}
                  </p>
                </div>
              ) : (
                filtered.map((conv) => (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => setSelectedId(conv.id)}
                    className={`w-full flex items-center gap-3 px-4 py-3 border-b border-border/50 text-right transition-colors ${
                      selectedId === conv.id ? "bg-muted/10" : "hover:bg-muted/5"
                    }`}
                  >
                    <div className="size-[44px] rounded-full bg-muted/20 flex items-center justify-center text-[14px] font-medium text-muted-foreground shrink-0 overflow-hidden">
                      {conv.otherUserAvatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={conv.otherUserAvatarUrl} alt="" className="w-full h-full object-cover" />
                      ) : (
                        conv.otherUserName.slice(0, 2)
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span
                          className={`text-[15px] truncate ${
                            conv.unreadCount > 0 ? "font-semibold" : "font-normal"
                          } text-black`}
                        >
                          {conv.otherUserName || "—"}
                        </span>
                        <span className="text-[12px] text-muted-foreground shrink-0 ms-2">
                          {formatClock(conv.lastMessageAt, locale)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between mt-0.5">
                        <p className="text-[13px] text-muted-foreground truncate flex-1">{conv.lastMessage || "—"}</p>
                        {conv.unreadCount > 0 && (
                          <span className="ms-2 inline-flex size-5 items-center justify-center rounded-full bg-accent text-black text-[11px] font-medium">
                            {conv.unreadCount > 9 ? "9+" : conv.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Thread — left side in RTL. On mobile it's full-screen when a
              conversation is open, otherwise hidden behind the list. */}
          <div className={`${selectedId ? "flex" : "hidden"} md:flex flex-1 flex-col`}>
            {selectedId ? (
              <>
                {/* Mobile-only back-to-list header */}
                <div className="flex items-center p-3 border-b border-border md:hidden">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    aria-label={t("backToConversationsAria")}
                    className="flex items-center gap-1 text-[14px] font-medium text-primary"
                  >
                    <ChevronRight className="size-5" />
                    {t("back")}
                  </button>
                </div>
                <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3 sm:p-4">
                  {isLoadingMsgs ? (
                    <div className="flex justify-center pt-8"><Spinner /></div>
                  ) : messages.length === 0 ? (
                    <p className="text-center text-muted-foreground text-[14px]">{t("conversationStart")}</p>
                  ) : (
                    messages.map((m) => {
                      const isMine = m.senderId === currentUserId;
                      return (
                        <div
                          key={m.id}
                          className={`flex ${isMine ? "justify-start" : "justify-end"}`}
                        >
                          <div
                            className={`max-w-[86%] rounded-[12px] px-3 py-2 text-[14px] whitespace-pre-wrap break-words sm:max-w-[70%] ${
                              isMine
                                ? "bg-primary text-white"
                                : "bg-muted/15 text-foreground"
                            } ${m.pendingId ? "opacity-70" : ""}`}
                          >
                            {m.body}
                            <div className={`mt-1 text-[10px] ${isMine ? "text-white/70" : "text-muted-foreground"}`}>
                              {/* Still on its way — no server time to show yet. */}
                              {m.pendingId ? tPlus("sending") : formatClock(m.createdAt, locale)}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>
                <div className="p-3 border-t border-border flex gap-2">
                  <Input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    placeholder={t("composerPlaceholder")}
                    aria-label={t("composerPlaceholder")}
                    className="flex-1 h-[44px]"
                  />
                  <button
                    type="button"
                    onClick={handleSend}
                    disabled={isSending || !draft.trim()}
                    aria-label={t("sendAria")}
                    className="size-[44px] rounded-[8px] bg-accent flex items-center justify-center shrink-0 disabled:opacity-50"
                  >
                    {isSending ? <Spinner size="sm" /> : <Send className="size-5 text-black" />}
                  </button>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center">
                <EmptyState title={t("selectConversation")} description={resolvedEmptyDescription} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
