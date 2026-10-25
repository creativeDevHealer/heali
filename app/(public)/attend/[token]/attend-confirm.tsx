"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { confirmAttendanceByToken } from "./actions";
import { AttendanceDone } from "./attendance-done";

/** The one button on the signed-out confirmation page, and what follows it. */
export function AttendConfirm({ token }: { token: string }) {
  const t = useTranslations("surveyScan");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [error, setError] = useState("");
  const [reviewToken, setReviewToken] = useState<string | null>(null);

  const confirm = async () => {
    setState("sending");
    const result = await confirmAttendanceByToken(token);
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
      <Button className="h-[48px] w-full text-[16px]" onClick={confirm} disabled={state === "sending"}>
        {state === "sending" ? <Spinner size="sm" /> : t("attendConfirm")}
      </Button>
      {state === "error" && <p className="mt-3 text-[14px] text-destructive">{error}</p>}
    </div>
  );
}
