"use client";

import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { MessageSquareQuote } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { submitTestimonial } from "./actions";

const MIN_LENGTH = 10;
const MAX_LENGTH = 600;
const NAME_MAX = 40;

/**
 * Client notes 2026-09-28 §3 — at the end of the survey, ask for a short
 * testimonial about Heali for the website: the text, the name to show (their
 * first name, pre-filled and editable) and explicit consent to publish.
 *
 * Optional and one step: "No thanks" simply closes it. What's sent waits for an
 * admin's approval before it appears anywhere, which the form says up front.
 */
export function TestimonialPrompt({
  bookingId,
  defaultName,
}: {
  bookingId: string;
  defaultName: string;
}) {
  const t = useTranslations("sitePlus.testimonialPrompt");
  const [body, setBody] = useState("");
  const [name, setName] = useState(defaultName);
  const [consent, setConsent] = useState(false);
  const [phase, setPhase] = useState<"form" | "sent" | "dismissed">("form");
  const bodyId = useId();
  const nameId = useId();
  const consentId = useId();

  const { mutate, isPending } = useMutation({
    mutationFn: () => submitTestimonial(bookingId, body, name, consent),
    onSuccess: (result) => {
      if (result.success) setPhase("sent");
      else toast.error(result.error ?? t("errorSubmit"));
    },
    onError: () => toast.error(t("errorSubmit")),
  });

  if (phase === "dismissed") return null;

  if (phase === "sent") {
    return (
      <div role="status" className="mt-8 w-full rounded-[16px] bg-[#e0ffed] p-5 text-start">
        <p className="text-[16px] font-semibold text-black">{t("sentTitle")}</p>
        <p className="mt-1 text-[14px] text-[#444]">{t("sentBody")}</p>
      </div>
    );
  }

  const trimmedLength = body.trim().length;
  const canSubmit = consent && name.trim().length > 0 && trimmedLength >= MIN_LENGTH && !isPending;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit) mutate();
      }}
      className="mt-8 flex w-full flex-col gap-4 rounded-[16px] border border-border bg-white p-5 text-start shadow-sm"
    >
      <div className="flex items-start gap-3">
        <MessageSquareQuote className="mt-0.5 size-6 shrink-0 text-primary" aria-hidden />
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] font-semibold text-black">{t("title")}</h2>
          <p className="text-[14px] text-muted-foreground">{t("description")}</p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={bodyId} className="text-[14px] font-medium text-black">
          {t("bodyLabel")}
        </label>
        <textarea
          id={bodyId}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={MAX_LENGTH}
          placeholder={t("bodyPlaceholder")}
          aria-describedby={`${bodyId}-count`}
          className="min-h-[110px] w-full resize-none rounded-[10px] border border-[#cddbdb] bg-white px-3 py-2 text-[14px]"
        />
        <span id={`${bodyId}-count`} className="text-[12px] text-muted-foreground">
          {trimmedLength < MIN_LENGTH
            ? t("minChars", { min: MIN_LENGTH })
            : t("charsLeft", { count: MAX_LENGTH - body.length })}
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={nameId} className="text-[14px] font-medium text-black">
          {t("nameLabel")}
        </label>
        <Input
          id={nameId}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={NAME_MAX}
          aria-describedby={`${nameId}-hint`}
          autoComplete="given-name"
        />
        <span id={`${nameId}-hint`} className="text-[12px] text-muted-foreground">
          {t("nameHint")}
        </span>
      </div>

      <div className="flex items-start gap-2">
        <input
          id={consentId}
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-0.5 size-[18px] shrink-0 rounded accent-primary"
        />
        <label htmlFor={consentId} className="cursor-pointer text-[14px] text-black">
          {t("consentLabel")}
        </label>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" disabled={!canSubmit} className="h-[46px] flex-1 bg-accent text-[15px] text-black hover:bg-accent/90">
          {isPending ? <Spinner size="sm" /> : t("submit")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => setPhase("dismissed")}
          className="h-[46px] text-[15px] text-muted-foreground"
        >
          {t("skip")}
        </Button>
      </div>
    </form>
  );
}
