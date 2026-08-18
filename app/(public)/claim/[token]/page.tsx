"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Gift, Wallet } from "lucide-react";
import { AuthLayout } from "@/components/shared/auth-layout";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { createClient } from "@/lib/supabase/client";
import { fetchClaimPreview, claimGift, type ClaimPreview } from "./actions";
import { useTranslations } from "next-intl";

/**
 * Gift claim landing — B2B notes #71–#74.
 *
 * The recipient arrives from the gift email. If they're signed in the credit
 * loads and they go straight to their wallet, where they can see what they
 * received before browsing (#73.1). If not, they log in or register first and
 * come back here.
 */
export default function ClaimGiftPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const router = useRouter();
  const t = useTranslations("claim");

  const [preview, setPreview] = useState<ClaimPreview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      const supabase = createClient();
      const [{ data }, claim] = await Promise.all([
        supabase.auth.getUser(),
        fetchClaimPreview(token),
      ]);
      setIsSignedIn(Boolean(data.user));
      setPreview(claim);
      setIsLoading(false);
    }
    void load();
  }, [token]);

  const handleClaim = async () => {
    setIsClaiming(true);
    setError("");
    const result = await claimGift(token);
    setIsClaiming(false);
    if (result.success) {
      // #73.1 — land on the wallet so the credit is visible immediately.
      router.push("/wallet");
    } else {
      setError(result.error ?? t("genericError"));
    }
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (!preview) {
    return (
      <AuthLayout>
        <div className="flex flex-col items-center gap-4 text-center">
          <h1 className="text-[28px] font-semibold text-foreground">{t("invalidLink")}</h1>
          <p className="text-[16px] font-light text-[#666]">
            {t("invalidBody")}
          </p>
          <Link href="/" className="text-primary underline-offset-4 hover:underline">
            {t("toHome")}
          </Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <div className="flex flex-col items-center gap-5 text-center">
        <div className="flex size-20 items-center justify-center rounded-full bg-accent/20">
          <Gift className="size-10 text-primary" />
        </div>

        <h1 className="text-[28px] font-semibold leading-tight text-foreground md:text-[34px]">
          {t("sentYouGift", { org: preview.orgName })}
        </h1>

        <div className="w-full rounded-[14px] border border-border bg-white p-5 text-right">
          <dl className="flex flex-col gap-2 text-[15px]">
            <div className="flex justify-between">
              <dd className="font-medium text-foreground">₪{preview.amount}</dd>
              <dt className="text-muted-foreground">{t("creditLabel")}</dt>
            </div>
            <div className="flex justify-between">
              <dd className="font-medium text-foreground">{preview.packageLabel}</dd>
              <dt className="text-muted-foreground">{t("giftType")}</dt>
            </div>
          </dl>
        </div>

        {preview.alreadyClaimed ? (
          <>
            <p className="text-[15px] text-muted-foreground">
              {t("alreadyClaimed")}
            </p>
            <Button onClick={() => router.push("/wallet")} className="w-full max-w-[320px]">
              <Wallet className="size-4" />
              {t("toMyWallet")}
            </Button>
          </>
        ) : isSignedIn ? (
          <>
            <p className="text-[15px] font-light text-[#666]">
              {t("signedInPrompt")}
            </p>
            {error && <p className="text-[14px] text-destructive">{error}</p>}
            <Button
              onClick={handleClaim}
              disabled={isClaiming}
              className="w-full max-w-[320px]"
            >
              {isClaiming ? (
                <Spinner size="sm" className="border-white/30 border-t-white" />
              ) : (
                t("loadToWallet")
              )}
            </Button>
          </>
        ) : (
          <>
            <p className="text-[15px] font-light text-[#666]">
              {t("signInPrompt")}
            </p>
            {/* Both paths return here, so the claim completes in one go. */}
            <div className="flex w-full max-w-[320px] flex-col gap-3">
              <Button
                onClick={() =>
                  router.push(`/login?next=${encodeURIComponent(`/claim/${token}`)}`)
                }
              >
                {t("loginExisting")}
              </Button>
              <Button
                variant="secondary"
                className="bg-[#F4F7F7]"
                onClick={() =>
                  router.push(`/register/patient?next=${encodeURIComponent(`/claim/${token}`)}`)
                }
              >
                {t("quickRegister")}
              </Button>
            </div>
          </>
        )}
      </div>
    </AuthLayout>
  );
}
