"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { confirmAttendanceByToken } from "./actions";

/** The one button on the signed-out confirmation page, and what follows it. */
export function AttendConfirm({ token }: { token: string }) {
  const t = useTranslations("surveyScan");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [error, setError] = useState("");

  const confirm = async () => {
    setState("sending");
    const result = await confirmAttendanceByToken(token);
    if (result.success) {
      setState("done");
    } else {
      setError(result.error ?? t("scanConfirmError"));
      setState("error");
    }
  };

  if (state === "done") {
    return (
      <div className="mt-8 flex flex-col items-center">
        <div className="flex size-[88px] items-center justify-center rounded-full bg-[#e0ffed]">
          <div className="flex size-[56px] items-center justify-center rounded-full bg-accent">
            <Check className="size-7 text-white" strokeWidth={3} aria-hidden />
          </div>
        </div>
        <h2 className="mt-5 text-[20px] font-bold text-black">{t("attendDoneTitle")}</h2>
        <p className="mt-2 text-[15px] text-muted-foreground">{t("attendDoneBody")}</p>
      </div>
    );
  }

  return (
    <div className="mt-6 w-full">
      <Button className="h-[48px] w-full text-[16px]" onClick={confirm} disabled={state === "sending"}>
        {state === "sending" ? <Spinner size="sm" /> : t("attendConfirm")}
      </Button>
      {state === "error" && <p className="mt-3 text-[14px] text-destructive">{error}</p>}
    </div>
  );
}
