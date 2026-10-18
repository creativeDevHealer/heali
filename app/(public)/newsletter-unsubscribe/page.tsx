"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export default function NewsletterUnsubscribePage() {
  const t = useTranslations("contentPlus.newsletter");
  const [state, setState] = useState<"idle" | "working" | "done" | "error">("idle");
  const unsubscribe = async () => {
    setState("working");
    const query = window.location.search;
    try {
      const response = await fetch(`/api/email/unsubscribe${query}`, { method: "POST" });
      setState(response.ok ? "done" : "error");
    } catch {
      setState("error");
    }
  };
  return (
    <main className="mx-auto flex min-h-[60dvh] max-w-[500px] flex-col items-center justify-center gap-5 px-5 text-center">
      <h1 className="text-[26px] font-semibold">{t("unsubscribeTitle")}</h1>
      <p className="text-muted-foreground">{state === "done" ? t("unsubscribeDone") : t("unsubscribeBody")}</p>
      {state !== "done" && <Button onClick={unsubscribe} disabled={state === "working"}>{t("unsubscribeAction")}</Button>}
      {state === "error" && <p role="alert" className="text-destructive">{t("failed")}</p>}
    </main>
  );
}
