"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { MessageSquare } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { useUser } from "@/lib/user-context";
import { getOrCreateConversation, startConversationWithPractitioner } from "@/lib/messaging/actions";

interface StartConversationButtonProps {
  /** practitioner_profiles.id — what a therapist card or profile page has. */
  practitionerId?: string;
  /** users.id of the practitioner — used where only the account is known. */
  practitionerUserId?: string;
  /** Where to send the user once the conversation exists */
  redirectTo?: string;
  className?: string;
  label?: string;
  /** Icon only (the therapist card); the label becomes the accessible name. */
  compact?: boolean;
}

/**
 * Pressable button that opens (or creates) a conversation with a
 * practitioner and routes to the messages page with that conversation open.
 *
 * Client notes 2026-10-04 §4 — "sending a message doesn't work". It landed on
 * the inbox with nothing selected, a signed-out click only flashed "not signed
 * in", and an admin or therapist account got a generic error. Now: a
 * signed-out visitor goes to log in and comes back to this page; any account
 * other than a patient is told plainly that messaging is for patients; a
 * patient lands in the conversation itself.
 */
export function StartConversationButton({
  practitionerId,
  practitionerUserId,
  redirectTo = "/patient-messages",
  className = "flex items-center justify-center gap-2 w-full h-[44px] rounded-[8px] bg-[#f4f7f7] text-[16px] text-black",
  label,
  compact = false,
}: StartConversationButtonProps) {
  const t = useTranslations("messaging");
  const tFix = useTranslations("discoveryFix");
  const resolvedLabel = label ?? t("startConversation");
  const router = useRouter();
  const { authUser, role, isLoading: isUserLoading } = useUser();
  const [isStarting, setIsStarting] = useState(false);

  const goToLogin = () => {
    const here = `${window.location.pathname}${window.location.search}`;
    router.push(`/login?next=${encodeURIComponent(here)}`);
  };

  const handleClick = async () => {
    // While the session is still being read, the server decides instead.
    if (!isUserLoading && !authUser) {
      goToLogin();
      return;
    }
    if (role && role !== "patient") {
      toast.info(tFix("messagePatientsOnly"));
      return;
    }

    setIsStarting(true);
    try {
      const result = practitionerId
        ? await startConversationWithPractitioner(practitionerId)
        : practitionerUserId
          ? await getOrCreateConversation(practitionerUserId)
          : null;
      if (result?.success && result.data) {
        const separator = redirectTo.includes("?") ? "&" : "?";
        router.push(`${redirectTo}${separator}conversation=${encodeURIComponent(result.data.id)}`);
        return;
      }
      if (result?.code === "unauthenticated") {
        goToLogin();
        return;
      }
      if (result?.code === "not_patient") {
        toast.info(result.error ?? tFix("messagePatientsOnly"));
        return;
      }
      toast.error(result?.error ?? t("startConversationFailed"));
    } catch (err) {
      console.error("[StartConversationButton] failed:", err);
      toast.error(t("startConversationFailed"));
    } finally {
      setIsStarting(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isStarting}
      aria-label={compact ? resolvedLabel : undefined}
      title={compact ? resolvedLabel : undefined}
      className={className}
    >
      {isStarting ? <Spinner size="sm" /> : <MessageSquare className="size-4" aria-hidden />}
      {!compact && resolvedLabel}
    </button>
  );
}
