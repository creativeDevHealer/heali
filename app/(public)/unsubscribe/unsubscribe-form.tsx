"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { MailCheck, MailX } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { updateMarketingEmails } from "./actions";

/**
 * The choice itself — unsubscribe, or subscribe again after doing so. Shown
 * only once the page has checked the link's token. Nothing changes on arrival:
 * mail scanners open links, so leaving takes a click.
 */
export function UnsubscribeForm({
  userId,
  token,
  initiallyOptedOut,
}: {
  userId: string;
  token: string;
  initiallyOptedOut: boolean;
}) {
  const t = useTranslations("walletMore");
  const [optedOut, setOptedOut] = useState(initiallyOptedOut);
  // Says "done" rather than "already" once they've acted on this visit.
  const [changed, setChanged] = useState(false);

  const rollBack = (previous?: { optedOut: boolean; changed: boolean }) => {
    setOptedOut(previous?.optedOut ?? initiallyOptedOut);
    setChanged(previous?.changed ?? false);
    toast.error(t("unsubscribeError"));
  };

  const { mutate, isPending } = useMutation({
    mutationFn: (subscribe: boolean) => updateMarketingEmails(userId, token, subscribe),
    // Shown as done at once; put back if the save fails.
    onMutate: (subscribe) => {
      const previous = { optedOut, changed };
      setOptedOut(!subscribe);
      setChanged(true);
      return previous;
    },
    onSuccess: (result, _subscribe, previous) => {
      if (!result.success) rollBack(previous);
    },
    onError: (_err, _subscribe, previous) => rollBack(previous),
  });

  const Icon = optedOut ? MailX : MailCheck;
  const title = optedOut
    ? changed
      ? t("unsubscribedTitle")
      : t("alreadyUnsubscribedTitle")
    : changed
      ? t("resubscribedTitle")
      : t("unsubscribeTitle");
  const body = optedOut ? t("unsubscribedBody") : changed ? t("resubscribedBody") : t("unsubscribeBody");

  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <div className="flex size-16 items-center justify-center rounded-full bg-accent/20">
        <Icon className="size-8 text-primary" aria-hidden="true" />
      </div>
      <h1 className="text-[24px] font-semibold text-black md:text-[28px]">{title}</h1>
      <p className="max-w-[440px] text-[15px] text-muted-foreground">{body}</p>
      <div className="mt-2 flex flex-col items-stretch gap-3 sm:flex-row">
        {optedOut ? (
          <Button variant="secondary" className="bg-[#f4f7f7]" disabled={isPending} onClick={() => mutate(true)}>
            {isPending ? <Spinner size="sm" /> : t("resubscribe")}
          </Button>
        ) : changed ? null : (
          <Button disabled={isPending} onClick={() => mutate(false)}>
            {isPending ? <Spinner size="sm" className="border-white/30 border-t-white" /> : t("unsubscribeConfirm")}
          </Button>
        )}
        <Link
          href="/"
          className="inline-flex h-[44px] items-center justify-center rounded-[8px] border border-border bg-white px-6 text-[15px] text-black hover:bg-[#f4f7f7]"
        >
          {t("backHome")}
        </Link>
      </div>
    </div>
  );
}
