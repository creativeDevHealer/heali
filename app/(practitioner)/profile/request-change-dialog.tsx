"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { requestProfileChange } from "./change-actions";

/**
 * PRD §7.3 — "other requested changes should be forwarded to admin". The
 * therapist says what should change; every admin gets it in the app and makes
 * the edit from the therapist's admin page.
 */
export function RequestChangeDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("practitionerPlus.profile");
  const tCommon = useTranslations("common");
  const [message, setMessage] = useState("");

  const send = useMutation({
    mutationFn: (text: string) => requestProfileChange(text),
    onSuccess: (result) => {
      if (!result.success) {
        toast.error(result.error ?? tCommon("error"));
        return;
      }
      toast.success(t("changeRequestSent"));
      setMessage("");
      onOpenChange(false);
    },
    onError: (err) => {
      console.error("[requestProfileChange]", err);
      toast.error(tCommon("error"));
    },
  });

  const canSend = message.trim().length >= 3 && !send.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="text-start">
        <DialogHeader className="text-start sm:text-start">
          <DialogTitle>{t("changeRequestTitle")}</DialogTitle>
          <DialogDescription>{t("changeRequestDescription")}</DialogDescription>
        </DialogHeader>
        <label htmlFor="profile-change-request" className="sr-only">
          {t("changeRequestLabel")}
        </label>
        <Textarea
          id="profile-change-request"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={t("changeRequestPlaceholder")}
          maxLength={1000}
          className="min-h-[140px] text-[15px]"
        />
        {/* Send first in DOM = visual right in RTL, on every screen size. */}
        <DialogFooter className="flex-row justify-start gap-2 sm:justify-start">
          <Button onClick={() => send.mutate(message)} disabled={!canSend}>
            {send.isPending ? <Spinner size="sm" /> : t("changeRequestSend")}
          </Button>
          <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => onOpenChange(false)}>
            {tCommon("cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
