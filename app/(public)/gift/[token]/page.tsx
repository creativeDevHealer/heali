"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Gift, Wallet } from "lucide-react";
import { AuthLayout } from "@/components/shared/auth-layout";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { createClient } from "@/lib/supabase/client";
import { claimPackageGift, fetchGiftPreview, type PackageGiftPreview } from "./actions";
import { useTranslations } from "next-intl";

/**
 * Package gift claim — patient notes P63 and P64.
 *
 * Mirrors the B2B claim page: readable signed-out, both auth paths carry
 * `?next=` back here, and a successful claim lands in the wallet — where "my
 * packages" lives since client notes 2026-10-04 (part 3) — so the recipient
 * immediately sees what they got.
 */
export default function ClaimPackageGiftPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const t = useTranslations("gift");

  const [preview, setPreview] = useState<PackageGiftPreview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      const supabase = createClient();
      const [{ data }, gift] = await Promise.all([
        supabase.auth.getUser(),
        fetchGiftPreview(token),
      ]);
      setIsSignedIn(Boolean(data.user));
      setPreview(gift);
      setIsLoading(false);
    }
    void load();
  }, [token]);

  const handleClaim = async () => {
    setIsClaiming(true);
    setError("");
    const result = await claimPackageGift(token);
    setIsClaiming(false);
    if (result.success) {
      // The wallet's cached copy predates the claim.
      void queryClient.invalidateQueries({ queryKey: ["wallet"] });
      void queryClient.invalidateQueries({ queryKey: ["wallet-packages"] });
      router.push("/wallet");
    } else setError(result.error ?? t("error"));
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

  const next = encodeURIComponent(`/gift/${token}`);

  return (
    <AuthLayout>
      <div className="flex flex-col items-center gap-5 text-center">
        <div className="flex size-20 items-center justify-center rounded-full bg-accent/20">
          <Gift className="size-10 text-primary" />
        </div>

        <h1 className="text-[28px] font-semibold leading-tight text-foreground md:text-[34px]">
          {preview.buyerName || t("someone")} {t("sentYouPackage")}
        </h1>

        <div className="w-full rounded-[14px] border border-border bg-white p-5 text-right">
          <dl className="flex flex-col gap-2 text-[15px]">
            <div className="flex justify-between">
              <dd className="font-medium text-foreground">{preview.packageName}</dd>
              <dt className="text-muted-foreground">{t("packageLabel")}</dt>
            </div>
            <div className="flex justify-between">
              <dd className="font-medium tabular-nums text-foreground">{preview.sessions}</dd>
              <dt className="text-muted-foreground">{t("treatments")}</dt>
            </div>
            {/* P64 — say up front what the package can be redeemed on */}
            <div className="flex justify-between gap-4">
              <dd className="text-end font-medium text-foreground">
                {preview.isOpen ? t("allTreatments") : preview.domainNames.join(", ")}
              </dd>
              <dt className="shrink-0 text-muted-foreground">{t("redeemableIn")}</dt>
            </div>
          </dl>
        </div>

        {preview.personalMessage && (
          <blockquote className="w-full rounded-[12px] border-e-[3px] border-accent bg-[#f4f7f7] p-4 text-right text-[15px] text-foreground">
            {preview.personalMessage}
          </blockquote>
        )}

        {preview.alreadyClaimed ? (
          <>
            <p className="text-[15px] text-muted-foreground">
              {t("alreadyClaimed")}
            </p>
            <Button
              onClick={() => router.push("/wallet")}
              className="w-full max-w-[320px]"
            >
              <Wallet className="size-4" />
              {t("toMyPackages")}
            </Button>
          </>
        ) : isSignedIn ? (
          <>
            {error && <p className="text-[14px] text-destructive">{error}</p>}
            <Button onClick={handleClaim} disabled={isClaiming} className="w-full max-w-[320px]">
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
            <div className="flex w-full max-w-[320px] flex-col gap-3">
              <Button onClick={() => router.push(`/login?next=${next}`)}>
                {t("loginExisting")}
              </Button>
              <Button
                variant="secondary"
                className="bg-[#F4F7F7]"
                onClick={() => router.push(`/register/patient?next=${next}`)}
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
