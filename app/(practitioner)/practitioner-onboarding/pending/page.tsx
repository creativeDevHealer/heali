"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Clock } from "lucide-react";

export default function PendingApprovalPage() {
  const router = useRouter();
  const t = useTranslations("onboarding.practitioner");

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-6">
      {/* Progress bar at 100% */}
      <div className="absolute top-0 left-0 right-0 h-1 bg-muted/30">
        <div className="h-full w-full bg-accent" />
      </div>

      <div className="flex max-w-[460px] flex-col items-center text-center">
        {/* Illustration */}
        <div className="mb-8 flex h-44 w-44 items-center justify-center rounded-full bg-accent/20">
          <Clock className="h-20 w-20 text-primary" />
        </div>

        <h1 className="text-[40px] font-semibold leading-tight text-foreground">
          {t("pendingTitle")}
        </h1>
        <p className="mt-4 text-[18px] font-light leading-relaxed text-[#666]">
          {t("pendingBodyLine1")}
          <br />
          {t("pendingBodyLine2")}
        </p>

        {/* #30 — the single "go to home page" button is replaced by the two
            things a newly-submitted therapist actually needs to do next.
            Equal visual weight on purpose: neither is secondary. */}
        <div className="mt-10 flex w-full max-w-[520px] flex-col gap-3 sm:flex-row">
          <Button
            variant="accent"
            className="flex-1"
            onClick={() => router.push("/profile")}
          >
            {t("pendingAddBankDetails")}
          </Button>
          <Button
            variant="accent"
            className="flex-1"
            onClick={() => router.push("/availability")}
          >
            {t("pendingUpdateAvailability")}
          </Button>
        </div>
      </div>
    </div>
  );
}
