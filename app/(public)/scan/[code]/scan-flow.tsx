"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { AttendanceDone } from "@/app/(public)/attend/[token]/attendance-done";
import { confirmAttendance, requestScanLink } from "./actions";

/**
 * The printed card's two ways in (client notes 2026-10-25): one tap for a
 * signed-in patient; email or phone for anyone else, after which the
 * confirmation link waits in the account's inbox.
 */
export function ScanFlow({ code, signedIn }: { code: string; signedIn: boolean }) {
  const [mode, setMode] = useState<"signed-in" | "guest">(signedIn ? "signed-in" : "guest");
  return mode === "signed-in" ? (
    <SignedInConfirm code={code} onUseDetails={() => setMode("guest")} />
  ) : (
    <GuestIdentify code={code} />
  );
}

function SignedInConfirm({ code, onUseDetails }: { code: string; onUseDetails: () => void }) {
  const t = useTranslations("surveyScan");
  const tGuest = useTranslations("scanGuest");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [error, setError] = useState("");
  const [reviewToken, setReviewToken] = useState<string | null>(null);

  const confirm = async () => {
    setState("sending");
    const result = await confirmAttendance(code);
    if (result.success) {
      setReviewToken(result.reviewToken ?? null);
      setState("done");
    } else {
      setError(result.error ?? t("scanConfirmError"));
      setState("error");
    }
  };

  if (state === "done") return <AttendanceDone reviewToken={reviewToken} />;

  return (
    <div className="mt-6 w-full">
      <Button className="h-[48px] w-full text-[16px]" onClick={() => void confirm()} disabled={state === "sending"}>
        {state === "sending" ? <Spinner size="sm" /> : t("attendConfirm")}
      </Button>
      {state === "error" && (
        <>
          <p role="alert" className="mt-3 text-[14px] text-destructive">{error}</p>
          {/* Booked from another account, say: the details route still works. */}
          <Button variant="link" className="mt-1 w-full" onClick={onUseDetails}>
            {tGuest("useDetailsInstead")}
          </Button>
        </>
      )}
    </div>
  );
}

function GuestIdentify({ code }: { code: string }) {
  const tGuest = useTranslations("scanGuest");
  const [contact, setContact] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!contact.trim()) return;
    setState("sending");
    setError("");
    const result = await requestScanLink(code, contact);
    if (result.success) {
      setState("sent");
    } else {
      setError(result.error ?? tGuest("sendFailed"));
      setState("idle");
    }
  };

  if (state === "sent") {
    return (
      <div className="mt-8 flex w-full flex-col items-center">
        <div className="flex size-[88px] items-center justify-center rounded-full bg-[#e0ffed]">
          <MailCheck className="size-10 text-primary" aria-hidden />
        </div>
        <h2 className="mt-5 text-[20px] font-bold text-black">{tGuest("sentTitle")}</h2>
        {/* Worded for both outcomes on purpose — see requestScanLink. */}
        <p className="mt-2 text-[15px] text-muted-foreground">{tGuest("sentBody")}</p>
        <Button variant="link" className="mt-4" onClick={() => setState("idle")}>
          {tGuest("tryOtherDetails")}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="mt-6 flex w-full flex-col items-start gap-2" noValidate>
      <label htmlFor="scan-contact" className="text-[15px] font-medium text-foreground">
        {tGuest("contactLabel")}
      </label>
      <Input
        id="scan-contact"
        name="contact"
        value={contact}
        onChange={(event) => setContact(event.target.value)}
        maxLength={254}
        // Email or phone in one field, so no inputMode: either keyboard would
        // make the other awkward to type.
        autoComplete="email"
        placeholder={tGuest("contactPlaceholder")}
        aria-invalid={Boolean(error)}
        aria-describedby="scan-contact-hint"
      />
      <p id="scan-contact-hint" className="text-start text-[13px] text-muted-foreground">
        {tGuest("contactHint")}
      </p>
      {error && <p role="alert" className="text-start text-[14px] text-destructive">{error}</p>}
      <Button type="submit" className="mt-2 h-[48px] w-full text-[16px]" disabled={!contact.trim() || state === "sending"}>
        {state === "sending" ? <Spinner size="sm" /> : tGuest("sendLink")}
      </Button>
    </form>
  );
}
